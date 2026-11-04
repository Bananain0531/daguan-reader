export const RECHARGE_FEE_POLICY_VERSION = '8%-v1' as const;
export const RECHARGE_FEE_BASIS_POINTS = 800 as const;
export const MAX_RECHARGE_MICROS = 1_000_000_000_000;
/** Gross is the real payment in micro-CNY. Payments must be whole RMB cents.
 * The 8% fee is exactly representable in micro-CNY for every accepted amount.
 * This quote is computed by the server, never copied from request snapshots. */
export function quoteRecharge(amount: number) {
 if (!Number.isSafeInteger(amount) || amount <= 0 || amount > MAX_RECHARGE_MICROS || amount % 10_000 !== 0) throw new RangeError('Recharge payment must be positive whole CNY cents within the limit');
 const gross = BigInt(amount), fee = gross * BigInt(RECHARGE_FEE_BASIS_POINTS) / BigInt(10_000);
 return {fee_policy_version: RECHARGE_FEE_POLICY_VERSION, fee_basis_points: RECHARGE_FEE_BASIS_POINTS, fee_amount: Number(fee), net_amount: Number(gross - fee)};
}
