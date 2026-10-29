import { MPL_CORE_PROGRAM_ID } from "@metaplex-foundation/mpl-core";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { ComputeBudgetProgram, PublicKey } from "@solana/web3.js";

export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export const CORE_PROGRAM_ID = new PublicKey(MPL_CORE_PROGRAM_ID);
export const COMPUTE_BUDGET_PROGRAM_ID = ComputeBudgetProgram.programId;
export { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID };
