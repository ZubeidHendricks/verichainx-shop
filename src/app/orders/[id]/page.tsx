import { Suspense } from "react";

import { OrderStatus } from "@/components/OrderStatus";

async function Order({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <OrderStatus id={id} />;
}

export default function OrderPage({ params }: PageProps<"/orders/[id]">) {
  return (
    <div className="mx-auto max-w-4xl px-4 py-10">
      <Suspense fallback={<p className="text-[var(--ink-soft)]">Loading the order…</p>}>
        <Order params={params} />
      </Suspense>
    </div>
  );
}
