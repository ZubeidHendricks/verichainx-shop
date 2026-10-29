import { mplCore } from "@metaplex-foundation/mpl-core";
import { createSignerFromKeypair, signerIdentity, type Signer, type Umi } from "@metaplex-foundation/umi";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { fromWeb3JsKeypair } from "@metaplex-foundation/umi-web3js-adapters";
import type { Keypair } from "@solana/web3.js";

import { feePayer, rpcUrl } from "../env";

let umi: Umi | undefined;

// Umi for Metaplex Core, with the service fee payer as identity and payer.
export function getUmi(): Umi {
  if (!umi) {
    umi = createUmi(rpcUrl(), "confirmed").use(mplCore());
    umi.use(signerIdentity(umiSigner(feePayer(), umi)));
  }
  return umi;
}

export function umiSigner(kp: Keypair, u: Umi = getUmi()): Signer {
  return createSignerFromKeypair(u, fromWeb3JsKeypair(kp));
}
