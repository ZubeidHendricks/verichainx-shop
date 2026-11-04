import { MyItems } from "@/components/MyItems";

export const metadata = { title: "My items · VeriChainX" };

export default function MinePage() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <MyItems />
    </div>
  );
}
