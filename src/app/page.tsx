import type { Metadata, ResolvingMetadata } from "next";
import { prisma } from "@/lib/prisma";
import { resolvePublicPrice } from "@/lib/pricing";
import { deviceImage } from "@/lib/deviceImage";
import { productSlug, SITE_URL } from "@/lib/seo";
import { resolveLook, type LookParams } from "@/lib/look";
import ShopClient from "./ShopClient";

const CATEGORY_ORDER = [
  "router",
  "access-point",
  "wireless-bridge",
  "sw-poe",
  "sw-manage",
  "sw-unmanage",
  "camera-analog",
  "camera-ip",
  "camera-wifi",
  "nvr",
  "dvr",
  "cable",
  "harddisk",
  "sd-card",
  "usb-flash",
  "monitor",
  "satellite",
  "ac-scanner",
  "ac-lock",
  "ac-barrier",
  "ac-card",
  "peripheral",
  "mobile-accessory",
  "power",
  "smart-home",
  "accessory",
];

export const dynamic = "force-dynamic";

// Links shared to LINE/Facebook show the mountain card (festive in season).
// Everything else is inherited from the root layout.
export async function generateMetadata(
  { searchParams }: { searchParams: Promise<LookParams> },
  parent: ResolvingMetadata,
): Promise<Metadata> {
  const { festival } = resolveLook(await searchParams);
  const { openGraph, twitter } = await parent;
  const url = `/season/share-${festival ?? "doi"}.jpg`;
  return {
    openGraph: { ...openGraph, images: [{ url, width: 1200, height: 630, alt: "NETDOI" }] } as Metadata["openGraph"],
    twitter: {
      card: "summary_large_image",
      title: twitter?.title ?? undefined,
      description: twitter?.description ?? undefined,
      images: [url],
    },
  };
}

// PUBLIC home page. No login. MUST NOT expose cost price (priceMember) or the
// online min/max range — only one computed sale price per item is sent to the
// client.
export default async function ShopHome({
  searchParams,
}: {
  searchParams: Promise<LookParams>;
}) {
  const look = resolveLook(await searchParams);

  const rows = await prisma.product.findMany({
    where: {
      // "hidden" = staff-only, never shown on the storefront. SOLD OUT still
      // renders (badge, no price/cart) so customers know the item exists.
      status: { not: "hidden" },
    },
    // select ONLY public-safe fields. priceMember is never selected.
    select: {
      id: true,
      brand: true,
      category: true,
      categoryLabel: true,
      model: true,
      name: true,
      onlineMin: true,
      onlineMax: true,
      publicPriceOverride: true,
      publicPriceSupplier: true,
      supplierCosts: true,
      status: true,
      viewCount: true,
    },
  });

  // collapse min/max into a single public price server-side; do NOT ship the
  // range. price is null for "coming soon" items (no cost quote yet) AND for
  // SOLD OUT items (never show a price for something you can't sell) — those
  // still render, just without a price / add-to-cart control.
  const products = rows
    .map((r) => ({
      id: r.id,
      brand: r.brand,
      category: r.category,
      categoryLabel: r.categoryLabel,
      model: r.model,
      name: r.name,
      price:
        r.status === "SOLD OUT"
          ? null
          : resolvePublicPrice({
              ...r,
              supplierCosts: r.supplierCosts as Record<string, number> | null,
            }),
      soldOut: r.status === "SOLD OUT",
      image: deviceImage(r.model, r.brand),
      slug: productSlug(r),
      viewCount: r.viewCount,
    }))
    .sort((a, b) => {
      // Cisco pinned to the very top of the grid (new partner brand, 2026-08 —
      // push it above the normal category order regardless of what it is).
      const pinA = a.brand === "Cisco" ? 0 : 1;
      const pinB = b.brand === "Cisco" ? 0 : 1;
      if (pinA !== pinB) return pinA - pinB;
      const ca = CATEGORY_ORDER.indexOf(a.category);
      const cb = CATEGORY_ORDER.indexOf(b.category);
      if (ca !== cb) return ca - cb;
      if (a.brand !== b.brand) return a.brand.localeCompare(b.brand);
      return a.model.localeCompare(b.model);
    });

  const categories = CATEGORY_ORDER.map((key) => {
    const label = products.find((p) => p.category === key)?.categoryLabel;
    return label ? { key, label } : null;
  }).filter(Boolean) as { key: string; label: string }[];

  return <ShopClient products={products} categories={categories} siteUrl={SITE_URL} look={look} />;
}
