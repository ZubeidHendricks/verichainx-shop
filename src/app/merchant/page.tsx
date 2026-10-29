import { MerchantDashboard } from "@/components/MerchantDashboard";

export const metadata = { title: "Sell · VeriChainX" };

export default function MerchantPage() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <MerchantDashboard />
    </div>
  );
}
