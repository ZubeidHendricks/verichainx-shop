import {
  addPlugin,
  approvePluginAuthority,
  create,
  createCollection,
  fetchAsset,
  fetchCollection,
  revokePluginAuthority,
  transfer,
  type AssetV1,
} from "@metaplex-foundation/mpl-core";
import {
  createNoopSigner,
  generateSigner,
  publicKey as umiPk,
  type Signer,
  type TransactionBuilder,
} from "@metaplex-foundation/umi";
import { toWeb3JsInstruction } from "@metaplex-foundation/umi-web3js-adapters";
import { PublicKey, type Keypair, type TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";

import { settlementKey } from "../env";
import { getUmi, umiSigner } from "./umi";

async function send(builder: TransactionBuilder) {
  const { signature } = await builder.sendAndConfirm(getUmi(), {
    confirm: { commitment: "confirmed" },
  });
  return bs58.encode(signature);
}

export function newAssetSigner() {
  return generateSigner(getUmi());
}

// One Core collection per merchant, named after the store; the vault is its update authority (§7.2).
export async function createMerchantCollection(name: string, uri: string, vault: Keypair) {
  const collection = generateSigner(getUmi());
  await send(
    createCollection(getUmi(), {
      collection,
      name: name.slice(0, 32),
      uri,
      updateAuthority: umiPk(vault.publicKey.toBase58()),
    }),
  );
  return collection.publicKey.toString();
}

export type MintArgs = {
  asset: Signer;
  name: string;
  uri: string;
  owner: PublicKey;
  collection: string;
  vault: Keypair;
  attributes: Record<string, string>;
};

export async function mintItemAsset(a: MintArgs) {
  const umi = getUmi();
  const collection = await fetchCollection(umi, umiPk(a.collection));
  return send(
    create(umi, {
      asset: a.asset,
      name: a.name.slice(0, 32),
      uri: a.uri,
      owner: umiPk(a.owner.toBase58()),
      collection,
      authority: umiSigner(a.vault),
      plugins: [
        {
          type: "Attributes",
          attributeList: Object.entries(a.attributes).map(([key, value]) => ({ key, value })),
        },
      ],
    }),
  );
}

export type AssetInfo = {
  address: string;
  owner: string;
  name: string;
  uri: string;
  collection: string | null;
  transferDelegate: string | null;
  attributes: Record<string, string>;
};

export function toAssetInfo(asset: AssetV1): AssetInfo {
  const td = asset.transferDelegate?.authority;
  return {
    address: asset.publicKey.toString(),
    owner: asset.owner.toString(),
    name: asset.name,
    uri: asset.uri,
    collection:
      asset.updateAuthority.type === "Collection" ? (asset.updateAuthority.address?.toString() ?? null) : null,
    transferDelegate: td?.type === "Address" ? (td.address?.toString() ?? null) : null,
    attributes: Object.fromEntries(
      (asset.attributes?.attributeList ?? []).map((a) => [a.key, a.value]),
    ),
  };
}

// Ownership lookup (§7.6): reads the Core account directly, cached for 10 seconds unless `fresh`.
const cache = new Map<string, { at: number; info: AssetInfo | null }>();

export async function getAssetInfo(address: string, { fresh = false } = {}): Promise<AssetInfo | null> {
  const hit = cache.get(address);
  if (!fresh && hit && Date.now() - hit.at < 10_000) return hit.info;
  try {
    new PublicKey(address);
  } catch {
    return null;
  }
  let info: AssetInfo | null = null;
  for (let attempt = 0; ; attempt++) {
    try {
      info = toAssetInfo(await fetchAsset(getUmi(), umiPk(address)));
      break;
    } catch (err) {
      const msg = String((err as Error)?.message ?? err);
      // Missing or not a Core asset: a real "not found". Anything else is RPC trouble: retry, then throw.
      if (/AccountNotFound|not found|discriminator|expected type|deserializ/i.test(msg) && !/fetch failed|429|timeout|ECONN/i.test(msg)) {
        info = null;
        break;
      }
      if (attempt >= 2) throw err;
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
  cache.set(address, { at: Date.now(), info });
  return info;
}

function delegateBuilder(asset: AssetV1, owner: Signer, delegate: PublicKey | null) {
  const umi = getUmi();
  const collection = toAssetInfo(asset).collection ?? undefined;
  const base = { asset: asset.publicKey, collection: collection ? umiPk(collection) : undefined, authority: owner };
  if (!delegate) {
    return revokePluginAuthority(umi, { ...base, plugin: { type: "TransferDelegate" } });
  }
  const authority = { type: "Address" as const, address: umiPk(delegate.toBase58()) };
  if (asset.transferDelegate) {
    return approvePluginAuthority(umi, { ...base, plugin: { type: "TransferDelegate" }, newAuthority: authority });
  }
  return addPlugin(umi, { ...base, plugin: { type: "TransferDelegate", authority } });
}

// Listing sets the transfer delegate to the settlement key so the service can co-sign the NFT leg of a
// sale without the owner's key (§7.2). Delisting revokes it. For a service-held vault we sign here.
export async function setTransferDelegate(address: string, owner: Keypair, listed: boolean) {
  const asset = await fetchAsset(getUmi(), umiPk(address));
  const current = toAssetInfo(asset).transferDelegate;
  const target = listed ? settlementKey().publicKey.toBase58() : null;
  if (current === target) return null;
  if (!listed && !asset.transferDelegate) return null;
  const sig = await send(delegateBuilder(asset, umiSigner(owner), listed ? settlementKey().publicKey : null));
  cache.delete(address);
  return sig;
}

// The same instructions for an owner who signs in their own wallet (resale listing).
export async function delegateInstructions(address: string, owner: PublicKey, listed: boolean) {
  const asset = await fetchAsset(getUmi(), umiPk(address));
  const signer = createNoopSigner(umiPk(owner.toBase58()));
  return delegateBuilder(asset, signer, listed ? settlementKey().publicKey : null)
    .getInstructions()
    .map(toWeb3JsInstruction);
}

// transferV1 signed by the settlement key as transfer delegate, paid by the fee payer.
export function transferInstruction(args: {
  asset: AssetInfo;
  authority: PublicKey;
  payer: PublicKey;
  newOwner: PublicKey;
}): TransactionInstruction {
  const umi = getUmi();
  const ixs = transfer(umi, {
    asset: {
      publicKey: umiPk(args.asset.address),
      owner: umiPk(args.asset.owner),
      oracles: [],
      lifecycleHooks: [],
    } as never,
    collection: args.asset.collection
      ? ({ publicKey: umiPk(args.asset.collection), oracles: [], lifecycleHooks: [] } as never)
      : undefined,
    authority: createNoopSigner(umiPk(args.authority.toBase58())),
    payer: createNoopSigner(umiPk(args.payer.toBase58())),
    newOwner: umiPk(args.newOwner.toBase58()),
  }).getInstructions();
  if (ixs.length !== 1) throw new Error(`expected one transfer instruction, got ${ixs.length}`);
  return toWeb3JsInstruction(ixs[0]);
}
