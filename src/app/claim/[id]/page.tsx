import { Suspense } from "react";

import { ClaimFlow } from "@/components/ClaimFlow";

async function Claim({ params }: { params: Promise<{ id: string }> }) {
  return <ClaimFlow id={(await params).id} />;
}

export default function ClaimPage({ params }: PageProps<"/claim/[id]">) {
  return (
    <div className="mx-auto max-w-4xl px-4 py-10">
      <Suspense fallback={<p className="text-[var(--ink-soft)]">Loading your claim…</p>}>
        <Claim params={params} />
      </Suspense>
    </div>
  );
}
