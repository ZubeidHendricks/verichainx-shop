// USDC amounts are bigint base units (6 decimals). Safe to import on the client.
export const USDC_DECIMALS = 6;

export const toUsdc = (units: bigint) => Number(units) / 10 ** USDC_DECIMALS;

export const fromUsdc = (amount: number) => BigInt(Math.round(amount * 10 ** USDC_DECIMALS));

export const formatUsdc = (units: bigint | string | number) =>
  `$${toUsdc(BigInt(units)).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

// Protocol fee in base units, rounded down so the buyer never pays more than the offer price.
export const feeFor = (price: bigint, bps: number) => (price * BigInt(bps)) / 10_000n;
