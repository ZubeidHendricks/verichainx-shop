import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
const { getAssetInfo } = await import("@/lib/solana/assets");
console.log(await getAssetInfo(process.argv[2], { fresh: true }));
console.log(await getAssetInfo("11111111111111111111111111111111", { fresh: true }).catch((e) => "threw " + e.message));
console.log(await getAssetInfo("9xKd7XyhN6rZB2ukSSs8W8u56DggzgZryLXUj3fyL8oA", { fresh: true }).catch((e) => "threw " + e.message));
