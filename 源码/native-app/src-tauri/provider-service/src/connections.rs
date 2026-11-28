use crate::ProviderError;
use serde::Deserialize;

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields, rename_all="camelCase")]
pub struct Connection {
    pub id:String, pub kind:String, pub name:String, pub endpoint:String,
    pub model:String, pub vision:bool, pub json_mode:bool,
    #[serde(default="default_effort")] pub reasoning_effort:String,
}
fn default_effort()->String {"default".into()}
pub fn valid_effort(value:&str)->bool {!value.is_empty()&&value.len()<=32&&value.as_bytes()[0].is_ascii_lowercase()&&value.bytes().all(|b|b.is_ascii_lowercase()||b.is_ascii_digit()||b"_-".contains(&b))}
pub fn valid_model(value:&str)->bool {!value.is_empty()&&value.len()<=120&&value.bytes().all(|b|b.is_ascii_alphanumeric()||b"._:/+@-".contains(&b))}
pub fn profile_target(app_id:&str,profile:Option<&str>)->Result<String,ProviderError> {
    let id=profile.unwrap_or("deepseek");
    if id.is_empty()||id.len()>48||!id.bytes().all(|b|b.is_ascii_lowercase()||b.is_ascii_digit()||b==b'-'){return Err(ProviderError::InvalidRequest)}
    if id=="deepseek" {return Ok(app_id.into())}
    if !cfg!(windows){return Err(ProviderError::UnsupportedPlatform)}
    Ok(format!("{app_id}/connections/{id}"))
}
impl Connection {
    pub fn is_agent(&self)->bool {matches!(self.kind.as_str(),"codex"|"kimi")}
    pub fn validate(&self)->Result<(),ProviderError> {
        profile_target("validate",Some(&self.id))?;
        if self.id=="deepseek"||self.name.is_empty()||self.name.len()>240||!valid_model(&self.model)||!valid_effort(&self.reasoning_effort){return Err(ProviderError::InvalidRequest)}
        match self.kind.as_str() {
            "openai" if !matches!(self.id.as_str(),"codex"|"kimi")=>{
                let url=reqwest::Url::parse(&self.endpoint).map_err(|_|ProviderError::InvalidRequest)?;
                if self.endpoint.len()>500||url.scheme()!="https"||url.host_str().is_none()||!url.username().is_empty()||url.password().is_some()||url.query().is_some()||url.fragment().is_some(){return Err(ProviderError::InvalidRequest)}
            },
            "codex"|"kimi" if self.id==self.kind&&self.endpoint.is_empty()=>{},
            _=>return Err(ProviderError::InvalidRequest),
        }
        Ok(())
    }
}

#[cfg(test)]mod tests {use super::*;
#[test]fn identifiers_are_not_commands(){assert!(valid_model("kimi-code/kimi-for-coding"));assert!(!valid_model("a --help"));assert!(!valid_model("$(x)"));assert!(profile_target("app",Some("../secret")).is_err());assert_eq!(profile_target("app",None).unwrap(),"app");}
}
