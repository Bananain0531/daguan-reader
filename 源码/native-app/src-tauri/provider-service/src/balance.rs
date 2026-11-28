use crate::{authorization, client, ProviderError};
use reqwest::{header, StatusCode};
use serde::{Deserialize, Serialize};
use std::time::Duration;
use zeroize::Zeroizing;

const ENDPOINT: &str = "https://api.deepseek.com/user/balance";
const MAX_BYTES: usize = 16 * 1024;

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all(serialize = "camelCase"))]
pub struct AccountBalance {
    is_available: bool,
    balance_infos: Vec<CurrencyBalance>,
}

#[derive(Debug, Deserialize, Serialize)]
enum Currency {
    #[serde(rename = "CNY")]
    Cny,
    #[serde(rename = "USD")]
    Usd,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all(serialize = "camelCase"))]
struct CurrencyBalance {
    currency: Currency,
    total_balance: String,
    granted_balance: String,
    topped_up_balance: String,
}

fn is_decimal(value: &str) -> bool {
    let unsigned = value.strip_prefix('-').unwrap_or(value);
    let digits = |part: &str| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit());
    match unsigned.split_once('.') {
        Some((whole, fraction)) => digits(whole) && digits(fraction),
        None => digits(unsigned),
    }
}

fn parse_balance(bytes: &[u8]) -> Result<AccountBalance, ProviderError> {
    let balance: AccountBalance =
        serde_json::from_slice(bytes).map_err(|_| ProviderError::Unavailable)?;
    for entry in &balance.balance_infos {
        let amounts = [&entry.total_balance, &entry.granted_balance, &entry.topped_up_balance];
        if !amounts.into_iter().all(|amount| is_decimal(amount)) {
            return Err(ProviderError::Unavailable);
        }
    }
    Ok(balance)
}

fn response_status(status: StatusCode) -> Result<(), ProviderError> {
    match status {
        StatusCode::OK => Ok(()),
        StatusCode::UNAUTHORIZED => Err(ProviderError::InvalidKey),
        StatusCode::FORBIDDEN => Err(ProviderError::Forbidden),
        StatusCode::TOO_MANY_REQUESTS => Err(ProviderError::Busy),
        _ => Err(ProviderError::Unavailable),
    }
}

fn network_error(error: reqwest::Error) -> ProviderError {
    if error.is_timeout() {
        ProviderError::Timeout
    } else {
        ProviderError::Unavailable
    }
}

pub async fn account_balance(
    app_id: &str,
    edition_key: Option<Zeroizing<Vec<u8>>>,
) -> Result<AccountBalance, ProviderError> {
    let mut response = client()?
        .get(ENDPOINT)
        .header(header::AUTHORIZATION, authorization(app_id, edition_key)?)
        .header(header::ACCEPT, "application/json")
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(network_error)?;
    response_status(response.status())?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network_error)? {
        if bytes.len() + chunk.len() > MAX_BYTES {
            return Err(ProviderError::ResponseTooLarge);
        }
        bytes.extend_from_slice(&chunk);
    }
    parse_balance(&bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, to_value};

    #[test]
    fn reads_all_currencies_preserving_amounts_and_availability() {
        let wire = json!({"is_available":false,"balance_infos":[
            {"currency":"CNY","total_balance":"-0.123456","granted_balance":"0","topped_up_balance":"-0.123456"},
            {"currency":"USD","total_balance":"20.0000","granted_balance":"0.00","topped_up_balance":"20.0000"}
        ], "service_metadata":"discard"});
        let output = to_value(parse_balance(wire.to_string().as_bytes()).unwrap()).unwrap();
        assert_eq!(output, json!({"isAvailable":false,"balanceInfos":[
            {"currency":"CNY","totalBalance":"-0.123456","grantedBalance":"0","toppedUpBalance":"-0.123456"},
            {"currency":"USD","totalBalance":"20.0000","grantedBalance":"0.00","toppedUpBalance":"20.0000"}
        ]}));
        assert!(parse_balance(br#"{"is_available":true,"balance_infos":[]}"#).is_ok());
    }

    #[test]
    fn malformed_data_and_auth_failures_are_not_reported_as_zero_balance() {
        let bad = br#"{"is_available":true,"balance_infos":[{"currency":"CNY","total_balance":"NaN","granted_balance":"0","topped_up_balance":"0"}]}"#;
        assert_eq!(parse_balance(bad).unwrap_err(), ProviderError::Unavailable);
        assert!(parse_balance(b"{}").is_err());
        assert_eq!(response_status(StatusCode::UNAUTHORIZED), Err(ProviderError::InvalidKey));
        assert_eq!(response_status(StatusCode::TOO_MANY_REQUESTS), Err(ProviderError::Busy));
    }
}
