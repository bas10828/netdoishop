"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { signOut } from "next-auth/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { productDoc } from "@/data/descriptions";
import { sellPrice, SUPPLIER_MARKUP } from "@/lib/supplierMarkup";
import RagAssistant from "@/components/RagAssistant";
import { SearchIcon } from "@/components/icons";

// per-supplier badge color so every row states its cost source at a glance —
// CMIT included (was previously left unlabeled, which read as "no source").
const SUPPLIER_BADGE_CLASS: Record<string, string> = {
  CMIT: "bg-slate-200 text-slate-700",
  SiS: "bg-indigo-100 text-indigo-700",
  "TP-Link": "bg-emerald-100 text-emerald-700",
};
function supplierBadgeClass(supplier: string): string {
  return SUPPLIER_BADGE_CLASS[supplier] ?? "bg-amber-100 text-amber-700";
}
function supplierTooltip(supplier: string): string {
  const markup = SUPPLIER_MARKUP[supplier] ?? 1.0;
  if (markup === 1.0) {
    return `ราคานี้ = ต้นทุน ${supplier} ตรง (ไม่มี markup) — คลิกเพื่อแก้ราคาช่างเอง`;
  }
  const pct = Math.round((markup - 1) * 100);
  return `ราคานี้ = ต้นทุน ${supplier} + markup ${pct}% (ราคาช่างที่ขายจริง) — คลิกเพื่อแก้ราคาช่างเอง`;
}
import { onlinePrices } from "@/lib/pricing";

type Product = {
  id: number;
  brand: string;
  category: string;
  categoryLabel: string;
  model: string;
  name: string;
  priceMember: number | null;
  supplier: string;
  supplierCosts: Record<string, number> | null;
  onlineMin: number | null;
  onlineMax: number | null;
  publicPriceOverride: number | null;
  publicPriceSupplier: string | null; // staff-chosen supplier basis for storefront price (null = auto/cheapest)
  publicPrice: number | null; // effective storefront price (override ?? auto)
  image: string;
  viewCount: number;
  status: string;
  sourceFile: string;
  sheetDate: string;
  note: string;
};

type EditField = "cost" | "public" | "rawcost";

const baht = (n: number | null) =>
  n === null ? "-" : n.toLocaleString("th-TH");

// Camera resolution is written inconsistently across brands/catalog text —
// TP-Link's own taglines pair these terms together ("2K/3MP", "3K/5MP"), and
// "1080p"/"2MP" are the same industry-standard equivalence — so a search for
// one should also find products only labeled with the other.
const RESOLUTION_SYNONYMS: Record<string, string[]> = {
  "2mp": ["1080p"],
  "1080p": ["2mp"],
  "3mp": ["2k"],
  "2k": ["3mp"],
  "5mp": ["3k"],
  "3k": ["5mp"],
};
function tokenMatches(haystack: string, token: string): boolean {
  if (haystack.includes(token)) return true;
  return (RESOLUTION_SYNONYMS[token] ?? []).some((alt) => haystack.includes(alt));
}
// staff/customers type brand names without the dash ("tplink", "dlink") —
// strip "-" from both the haystack and the query so it doesn't matter.
const dashless = (s: string) => s.toLowerCase().replace(/-/g, "");

// Ad-hoc service line added to a proposal document only (no Product row).
// unitPrice here is just the prefill default for a new row — staff can
// still edit it per document; bump DEFAULT_PRICE below to raise the
// baseline for every future proposal.
type CustomItem = { key: string; label: string; unit: string; qty: string; unitPrice: string };
const LABOR_PRESETS: { label: string; unit: string; defaultPrice: number }[] = [
  { label: "เดินสายร้อยท่อสีขาวสำหรับทำปลั๊กไฟ", unit: "จุด", defaultPrice: 800 },
];
let customItemSeq = 0;
function newCustomItem(preset: { label: string; unit: string; defaultPrice: number }): CustomItem {
  customItemSeq += 1;
  return {
    key: `custom-${customItemSeq}`,
    label: preset.label,
    unit: preset.unit,
    qty: "1",
    unitPrice: String(preset.defaultPrice),
  };
}

// Shared class strings so the table and the mobile cards stay visually in step.
const ctl =
  "rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const navBtn =
  "shrink-0 whitespace-nowrap rounded-full px-3.5 py-2 font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900";
const pagerBtn =
  "rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-600 transition disabled:opacity-40 enabled:hover:bg-slate-50";
// Dashed underline marks a click-to-edit value without an icon on every row.
const editablePrice =
  "rounded px-1.5 py-1 tabular-nums underline decoration-slate-300 decoration-dashed underline-offset-4 transition hover:bg-brand-50 hover:decoration-brand-500";

// Mobile cards only: phones have no hover or tooltip to signal "tap to edit".
// inline-block keeps the price's dashed underline from running under the icon.
const editCue = (
  <span className="ml-1 inline-block text-[11px]" aria-hidden="true">
    ✏️
  </span>
);

function statusPillClass(status: string): string {
  const color =
    status === "SOLD OUT"
      ? "bg-red-50 text-red-700"
      : status === "hidden"
      ? "bg-slate-200 text-slate-600"
      : "bg-emerald-50 text-emerald-700";
  return `cursor-pointer rounded-full border-none py-1 pl-2.5 pr-1 text-xs font-medium outline-none disabled:opacity-50 ${color}`;
}

export default function CatalogClient({
  products,
  categories,
  username,
  role,
  pendingCount,
}: {
  products: Product[];
  categories: { key: string; label: string }[];
  username: string;
  role: string;
  pendingCount: number;
}) {
  const [items, setItems] = useState<Product[]>(products);

  // which product list to mount: rendering both the mobile card list and the
  // desktop table (just CSS-hiding one) forced React to reconcile ~900 rows
  // twice on every keystroke/filter change — this only ever mounts one.
  // Defaults to the desktop table for the SSR/pre-hydration paint since that
  // matches most staff sessions; matchMedia flips it right after mount on phones.
  const [isMobile, setIsMobile] = useState(false);
  // header nav collapses into a dropdown below sm: 6 whitespace-nowrap
  // buttons in a flex-wrap row broke into 3 rows of clutter on a phone,
  // pushing the actual catalog down below the fold.
  const [navOpen, setNavOpen] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    setIsMobile(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const [q, setQ] = useState("");
  const [cat, setCat] = useState<string>("all");
  // filter by cost source (CMIT/SiS/TP-Link/...) — matches either the item's
  // active supplier OR any extra distributor quote on file (supplierCosts),
  // so "หา tplink/sis" finds a product even when CMIT is still the live default.
  const [supplierFilter, setSupplierFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  // finds products still missing storefront content — "no-photo" = falling
  // back to /devices/default.png, "no-desc" = productDoc() has nothing.
  const [contentFilter, setContentFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<string>("default");
  const [showMoreFilters, setShowMoreFilters] = useState(false);

  const suppliers = useMemo(() => {
    const present = new Set<string>();
    for (const p of items) {
      present.add(p.supplier);
      if (p.supplierCosts) for (const s of Object.keys(p.supplierCosts)) present.add(s);
    }
    return [...present].sort();
  }, [items]);

  // inline price editing — cost (ราคาทุน) or public storefront price
  const [editId, setEditId] = useState<number | null>(null);
  const [editField, setEditField] = useState<EditField>("cost");
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [togglingId, setTogglingId] = useState<number | null>(null);

  // row expand — ต้นทุนดิบ/เข้าชม/ใบราคา are reference info, not needed at a
  // glance; tucked behind a per-row toggle to keep the default table scannable.
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
  function toggleExpanded(id: number) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // image popup (price sheet OR product photo)
  const [sheetSrc, setSheetSrc] = useState<string | null>(null);
  const [sheetName, setSheetName] = useState("");

  // multi-select -> price-proposal generator (PDF/PNG for a customer quote)
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [priceDisplay, setPriceDisplay] = useState<"member" | "public" | "both">("public");
  const [generating, setGenerating] = useState<"pdf" | "png" | null>(null);
  const [showSummary, setShowSummary] = useState(false);
  // generated PNG pages, shown in a result panel so the user can share/save
  // them with a fresh tap (navigator.share needs user activation, which has
  // expired by the time the render request returns)
  const [pngPages, setPngPages] = useState<{ file: File; url: string }[] | null>(null);
  // editable price per item for THIS document only (id -> draft string), prefilled
  // with the real ราคาช่าง/ราคาหน้าร้าน — never saved back to the Product row
  const [draftMember, setDraftMember] = useState<Record<number, string>>({});
  const [draftPublic, setDraftPublic] = useState<Record<number, string>>({});
  // Bulk price adjust inside the quote summary. Only touches the draft prices
  // above, so it affects this quote and is never written to the product.
  const [adjustAmount, setAdjustAmount] = useState("10");
  // Tracks opt-outs rather than opt-ins so newly added items start included.
  const [adjustExcluded, setAdjustExcluded] = useState<Set<number>>(new Set());
  // จำนวน per item for THIS document only — defaults to 1, never saved back.
  const [qty, setQty] = useState<Record<number, string>>({});
  // ad-hoc service lines (e.g. labor) added to this document only.
  const [customItems, setCustomItems] = useState<CustomItem[]>([]);
  // which distributor's cost quote to base ต้นทุน/ราคาช่าง on for THIS document
  // — only relevant for items with more than one entry in supplierCosts
  // (e.g. we've received both a CMIT and a SiS sheet for the same model).
  // Defaults to the product's currently-active supplier.
  const [costSupplier, setCostSupplier] = useState<Record<number, string>>({});

  function supplierOptions(p: Product): string[] {
    const keys = p.supplierCosts ? Object.keys(p.supplierCosts) : [];
    return keys.length > 0 ? keys : [p.supplier];
  }

  function rawCostFor(p: Product, supplier: string): number | null {
    return p.supplierCosts?.[supplier] ?? (supplier === p.supplier ? p.priceMember : null);
  }

  function pickCostSupplier(p: Product, supplier: string) {
    setCostSupplier((prev) => ({ ...prev, [p.id]: supplier }));
    const raw = rawCostFor(p, supplier);
    if (raw !== null) {
      setDraftMember((prev) => ({ ...prev, [p.id]: String(sellPrice(raw, supplier)) }));
    }
  }

  function toggleAdjustItem(id: number) {
    setAdjustExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // Shifts the visible draft price(s) of the ticked quote lines. Lines with no
  // price (Coming Soon) are skipped; a price can't go below 0.
  function adjustDraftPrices(sign: 1 | -1) {
    const amount = Number(adjustAmount);
    if (!Number.isFinite(amount) || amount <= 0) return;
    const targets = items.filter((p) => selected.has(p.id) && !adjustExcluded.has(p.id));
    const shift = (
      prev: Record<number, string>,
      base: (p: Product) => number | null
    ): Record<number, string> => {
      const next = { ...prev };
      for (const p of targets) {
        const current = prev[p.id] ?? base(p);
        if (current === null || current === "") continue;
        const value = Number(current);
        if (Number.isFinite(value)) next[p.id] = String(Math.max(0, value + sign * amount));
      }
      return next;
    };
    if (priceDisplay === "member" || priceDisplay === "both") {
      setDraftMember((prev) => shift(prev, (p) => p.priceMember));
    }
    if (priceDisplay === "public" || priceDisplay === "both") {
      setDraftPublic((prev) => shift(prev, (p) => p.publicPrice));
    }
  }

  function qtyOf(p: Product): number {
    const n = Number(qty[p.id] ?? "1");
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 1;
  }

  function addCustomItem(preset: { label: string; unit: string; defaultPrice: number }) {
    setCustomItems((prev) => [...prev, newCustomItem(preset)]);
  }

  function updateCustomItem(key: string, patch: Partial<CustomItem>) {
    setCustomItems((prev) => prev.map((c) => (c.key === key ? { ...c, ...patch } : c)));
  }

  function removeCustomItem(key: string) {
    setCustomItems((prev) => prev.filter((c) => c.key !== key));
  }

  // Grand total for the summary modal — mirrors what the generated PDF/PNG
  // will show (see computeTotals in src/lib/proposal/data.ts).
  const proposalTotals = useMemo(() => {
    let member = 0;
    let pub = 0;
    for (const p of items) {
      if (!selected.has(p.id)) continue;
      const n = qtyOf(p);
      member += Number(draftMember[p.id] ?? p.priceMember ?? 0) * n;
      pub += Number(draftPublic[p.id] ?? p.publicPrice ?? 0) * n;
    }
    for (const c of customItems) {
      const line = Number(c.unitPrice || 0) * Number(c.qty || 0);
      member += line;
      pub += line;
    }
    return { member, public: pub };
  }, [items, selected, qty, draftMember, draftPublic, customItems]);

  const filtered = useMemo(() => {
    const term = dashless(q.trim());
    return items.filter((p) => {
      if (cat !== "all" && p.category !== cat) return false;
      if (supplierFilter !== "all") {
        const has = p.supplier === supplierFilter ||
          (p.supplierCosts ? supplierFilter in p.supplierCosts : false);
        if (!has) return false;
      }
      if (statusFilter !== "all" && p.status !== statusFilter) return false;
      if (contentFilter === "no-photo" && p.image !== "/devices/default.png") return false;
      if (contentFilter === "no-desc" && productDoc(p.brand, p.model)) return false;
      if (!term) return true;
      // multi-word search is AND-across-words over ALL fields combined, not
      // "does any single field contain the whole typed phrase" — otherwise
      // "dahua 2mp" never matches (brand="Dahua", the "2MP" is only in name)
      // even though "vigi 2mp" happens to work by accident (VIGI is repeated
      // inside that brand's own name field).
      const doc = productDoc(p.brand, p.model);
      const haystack = [
        p.brand,
        p.model,
        p.name,
        doc ? `${doc.tagline} ${doc.body} ${doc.specs.join(" ")}` : "",
      ]
        .join(" ");
      const haystackNorm = dashless(haystack);
      const tokens = term.split(/\s+/).filter(Boolean);
      return tokens.every((t) => tokenMatches(haystackNorm, t));
    });
  }, [items, q, cat, supplierFilter, statusFilter, contentFilter]);

  // sort is applied on top of filtering, kept as a separate step so "default"
  // can just reuse filtered's category/brand/model order untouched.
  const sorted = useMemo(() => {
    if (sortBy === "default") return filtered;
    const arr = [...filtered];
    switch (sortBy) {
      case "price-asc":
        arr.sort((a, b) => (a.publicPrice ?? Infinity) - (b.publicPrice ?? Infinity));
        break;
      case "price-desc":
        arr.sort((a, b) => (b.publicPrice ?? -Infinity) - (a.publicPrice ?? -Infinity));
        break;
      case "views-desc":
        arr.sort((a, b) => b.viewCount - a.viewCount);
        break;
      case "brand-az":
        arr.sort((a, b) => a.brand.localeCompare(b.brand) || a.model.localeCompare(b.model));
        break;
    }
    return arr;
  }, [filtered, sortBy]);

  // pagination — same pattern as the public shop (ShopClient.tsx): rendering
  // all ~900 rows at once was the real reason typing in search / flipping a
  // filter felt sluggish, since every keystroke re-reconciled the whole list.
  const [pageSize, setPageSize] = useState(20);
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const curPage = Math.min(page, totalPages);
  const paged = useMemo(
    () => sorted.slice((curPage - 1) * pageSize, curPage * pageSize),
    [sorted, curPage, pageSize]
  );
  const listTopRef = useRef<HTMLDivElement>(null);
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    listTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [curPage]);
  function goToPage(n: number) {
    setPage(Math.min(Math.max(1, n), totalPages));
  }
  function renderPager() {
    if (totalPages <= 1) return null;
    return (
      <div className="my-3 flex flex-wrap items-center justify-center gap-2 text-sm">
        <button onClick={() => goToPage(1)} disabled={curPage === 1} className={pagerBtn}>
          « แรก
        </button>
        <button onClick={() => goToPage(curPage - 1)} disabled={curPage === 1} className={pagerBtn}>
          ‹ ก่อนหน้า
        </button>
        <span className="px-2 tabular-nums text-slate-500">
          หน้า <span className="font-semibold text-slate-900">{curPage}</span> / {totalPages}
        </span>
        <button onClick={() => goToPage(curPage + 1)} disabled={curPage === totalPages} className={pagerBtn}>
          ถัดไป ›
        </button>
        <button onClick={() => goToPage(totalPages)} disabled={curPage === totalPages} className={pagerBtn}>
          สุดท้าย »
        </button>
      </div>
    );
  }

  function toggleSelected(id: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // "visible" = current page, matching what the checkbox column can actually see
  function toggleSelectAllVisible() {
    setSelected((prev) => {
      const allSelected = paged.length > 0 && paged.every((p) => prev.has(p.id));
      if (allSelected) {
        const next = new Set(prev);
        for (const p of paged) next.delete(p.id);
        return next;
      }
      return new Set([...prev, ...paged.map((p) => p.id)]);
    });
  }

  async function generateProposal(format: "pdf" | "png") {
    setGenerating(format);
    setError("");
    try {
      const overrides: {
        member: Record<number, number>;
        public: Record<number, number>;
        cost: Record<number, number>;
        costSupplier: Record<number, string>;
        qty: Record<number, number>;
      } = { member: {}, public: {}, cost: {}, costSupplier: {}, qty: {} };
      for (const p of items) {
        if (!selected.has(p.id)) continue;
        overrides.qty[p.id] = qtyOf(p);
        if (priceDisplay === "member" || priceDisplay === "both") {
          const v = Number(draftMember[p.id] ?? p.priceMember ?? 0);
          if (Number.isFinite(v)) overrides.member[p.id] = v;

          const sup = costSupplier[p.id] ?? p.supplier;
          const raw = rawCostFor(p, sup);
          if (raw !== null) {
            overrides.cost[p.id] = raw;
            overrides.costSupplier[p.id] = sup;
          }
        }
        if (priceDisplay === "public" || priceDisplay === "both") {
          const v = Number(draftPublic[p.id] ?? p.publicPrice ?? 0);
          if (Number.isFinite(v)) overrides.public[p.id] = v;
        }
      }
      const customItemsPayload = customItems.map((c) => ({
        label: c.label,
        unit: c.unit,
        qty: Math.max(1, Math.floor(Number(c.qty) || 1)),
        unitPrice: Math.max(0, Number(c.unitPrice) || 0),
      }));
      const res = await fetch("/api/proposal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productIds: [...selected],
          priceDisplay,
          format,
          overrides,
          customItems: customItemsPayload,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(body?.error ?? "สร้างใบเสนอราคาไม่สำเร็จ");
        return;
      }
      if (format === "png") {
        const body = (await res.json()) as { images: { filename: string; base64: string }[] };
        const pages = body.images.map(({ filename, base64 }) => {
          const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
          const file = new File([bytes], filename, { type: "image/png" });
          return { file, url: URL.createObjectURL(file) };
        });
        setPngPages(pages);
        setShowSummary(false);
        return;
      }
      const disposition = res.headers.get("Content-Disposition") ?? "";
      const filenameMatch = disposition.match(/filename="([^"]+)"/);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filenameMatch?.[1] ?? `netdoi-proposal-${new Date().toISOString().slice(0, 10)}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      setShowSummary(false);
    } catch {
      setError("เชื่อมต่อไม่ได้");
    } finally {
      setGenerating(null);
    }
  }

  function closePngPages() {
    pngPages?.forEach((p) => URL.revokeObjectURL(p.url));
    setPngPages(null);
  }

  const canSharePngs =
    pngPages !== null &&
    typeof navigator !== "undefined" &&
    typeof navigator.canShare === "function" &&
    navigator.canShare({ files: pngPages.map((p) => p.file) });

  async function sharePngPages() {
    if (!pngPages) return;
    try {
      await navigator.share({ files: pngPages.map((p) => p.file) });
    } catch (err) {
      // AbortError = user closed the share sheet; not an error
      if ((err as Error).name !== "AbortError") setError("แชร์ไม่สำเร็จ — กดค้างที่รูปเพื่อบันทึกแทน");
    }
  }

  function downloadPngPage(page: { file: File; url: string }) {
    const a = document.createElement("a");
    a.href = page.url;
    a.download = page.file.name;
    a.click();
  }

  // "เพิ่มเข้าใบเสนอราคา" from the RAG chat widget — the recommended ids are
  // often not on the currently loaded/paginated page (`items` is one page
  // of ~955 products), so a bare `selected.add(id)` would silently show
  // nothing for them in the summary modal below (it filters `items`, not
  // the DB). Fetch the real staff-shaped row for any id not already loaded
  // and merge it in first.
  async function addChatRecommendationsToProposal(ids: number[]) {
    setError("");
    const missing = ids.filter((id) => !items.some((p) => p.id === id));
    if (missing.length > 0) {
      try {
        const fetched = await Promise.all(
          missing.map((id) =>
            fetch(`/api/products/${id}`).then((r) => (r.ok ? (r.json() as Promise<Product>) : null))
          )
        );
        const valid = fetched.filter((p): p is Product => p !== null);
        if (valid.length > 0) setItems((prev) => [...prev, ...valid]);
      } catch {
        setError("โหลดข้อมูลสินค้าไม่สำเร็จ");
        return;
      }
    }
    setSelected((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => next.add(id));
      return next;
    });
    setShowSummary(true);
  }

  // A staff chat session elsewhere (RagWidgetGate on the storefront, not
  // just this page's own widget) hands off a "เพิ่มเข้าใบเสนอราคา" click via
  // ?proposalIds=1,2,3 instead of duplicating this page's selection/modal
  // state in a component that lives on every route. Runs once on mount;
  // strips the param afterward so a refresh/back-nav doesn't re-trigger it.
  const searchParams = useSearchParams();
  const router = useRouter();
  useEffect(() => {
    const raw = searchParams.get("proposalIds");
    if (!raw) return;
    const ids = raw
      .split(",")
      .map((s) => Number(s))
      .filter((n) => Number.isInteger(n));
    if (ids.length > 0) addChatRecommendationsToProposal(ids);
    router.replace("/catalog");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function startEdit(p: Product, field: EditField) {
    setError("");
    setEditId(p.id);
    setEditField(field);
    const cur =
      field === "rawcost"
        ? rawCostFor(p, p.supplier)
        : field === "cost"
        ? p.priceMember
        : p.publicPriceOverride;
    setDraft(cur === null ? "" : String(cur));
  }

  function cancelEdit() {
    setEditId(null);
    setDraft("");
    setError("");
  }

  async function saveEdit(id: number) {
    setSaving(true);
    setError("");
    try {
      const value = draft === "" ? null : Number(draft);
      if (editField === "rawcost" && value === null) {
        setError("ต้นทุนห้ามว่าง");
        setSaving(false);
        return;
      }
      const body =
        editField === "rawcost"
          ? { rawCost: value }
          : editField === "cost"
          ? { priceMember: value }
          : { publicPriceOverride: value };
      const res = await fetch(`/api/products/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        setError("บันทึกไม่สำเร็จ");
        setSaving(false);
        return;
      }
      const updated: Product = await res.json();
      // PATCH returns the bare row + effective publicPrice; keep the image
      // (not part of the DB row) from the existing client copy.
      setItems((prev) =>
        prev.map((p) => (p.id === id ? { ...updated, image: p.image } : p))
      );
      setEditId(null);
      setDraft("");
    } catch {
      setError("เชื่อมต่อไม่ได้");
    } finally {
      setSaving(false);
    }
  }

  // staff pick of which distributor's cost the PUBLIC storefront price is
  // computed from, for products with more than one supplier quote on file.
  // "" = auto (cheapest). Persisted immediately — this affects every visitor.
  async function setPublicPriceSupplier(p: Product, supplier: string) {
    setError("");
    try {
      const res = await fetch(`/api/products/${p.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ publicPriceSupplier: supplier === "" ? null : supplier }),
      });
      if (!res.ok) {
        setError("ตั้งค่าราคาหน้าร้านไม่สำเร็จ");
        return;
      }
      const updated: Product = await res.json();
      setItems((prev) => prev.map((x) => (x.id === p.id ? { ...updated, image: x.image } : x)));
    } catch {
      setError("เชื่อมต่อไม่ได้");
    }
  }

  // stock/visibility state: "in stock" (พร้อมขาย, normal) · "SOLD OUT" (still
  // shown on the storefront — badge, no price/cart) · "hidden" (excluded from
  // the storefront entirely).
  async function setStatus(p: Product, next: string) {
    setTogglingId(p.id);
    setError("");
    try {
      const res = await fetch(`/api/products/${p.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      if (!res.ok) {
        setError("เปลี่ยนสถานะไม่สำเร็จ");
        return;
      }
      const updated: Product = await res.json();
      setItems((prev) =>
        prev.map((x) => (x.id === p.id ? { ...updated, image: x.image } : x))
      );
    } catch {
      setError("เชื่อมต่อไม่ได้");
    } finally {
      setTogglingId(null);
    }
  }

  // bulk status change for every currently-selected item (the "เลือก N
  // รายการ" bar) — same PATCH as the per-row status dropdown, just fired for
  // each id. Selection is left as-is afterward so staff can see what changed.
  const [bulkStatusUpdating, setBulkStatusUpdating] = useState(false);
  async function bulkSetStatus(next: string) {
    setBulkStatusUpdating(true);
    setError("");
    try {
      const ids = [...selected];
      const results = await Promise.all(
        ids.map(async (id) => {
          const res = await fetch(`/api/products/${id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status: next }),
          });
          return res.ok ? ((await res.json()) as Product) : null;
        })
      );
      const byId = new Map(results.filter((r): r is Product => r !== null).map((r) => [r.id, r]));
      if (byId.size < ids.length) {
        setError(`เปลี่ยนสถานะไม่สำเร็จ ${ids.length - byId.size} รายการ`);
      }
      setItems((prev) =>
        prev.map((x) => {
          const updated = byId.get(x.id);
          return updated ? { ...updated, image: x.image } : x;
        })
      );
    } catch {
      setError("เชื่อมต่อไม่ได้");
    } finally {
      setBulkStatusUpdating(false);
    }
  }

  // shared inline number-editor (used by both price columns)
  function priceEditor(p: Product) {
    return (
      <div className="flex items-center justify-end gap-1">
        <input
          type="number"
          min={0}
          autoFocus
          value={draft}
          disabled={saving}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") saveEdit(p.id);
            if (e.key === "Escape") cancelEdit();
          }}
          className="w-24 rounded border border-slate-400 px-2 py-1 text-right outline-none focus:border-slate-700"
        />
        <button
          onClick={() => saveEdit(p.id)}
          disabled={saving}
          title="บันทึก"
          className="rounded bg-emerald-600 px-2 py-1 text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          ✓
        </button>
        <button
          onClick={cancelEdit}
          disabled={saving}
          title="ยกเลิก"
          className="rounded bg-slate-300 px-2 py-1 hover:bg-slate-400"
        >
          ✕
        </button>
      </div>
    );
  }

  const activeFilterCount = [supplierFilter, statusFilter, contentFilter].filter((f) => f !== "all").length;

  return (
    <main className="p-4 sm:px-6">
      {/* lifted clear of the "เลือก N รายการ" bulk-action bar below, which
          otherwise renders on top of (z-40 > z-30) and visually overlaps
          the chat button in the same bottom-right corner. The bar wraps to
          two lines on a phone, hence the larger offset there. */}
      <RagAssistant
        liftedBottomPx={selected.size > 0 && !showSummary ? (isMobile ? 128 : 88) : 16}
        onAddToProposal={addChatRecommendationsToProposal}
      />
      <header className="-mx-4 -mt-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 bg-white px-4 py-3 sm:-mx-6 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5" title="หน้าแรก">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="NETDOI" className="h-9 w-auto" />
          <div className="leading-tight">
            <h1 className="text-[15px] font-bold tracking-wide text-brand-900">NETDOI</h1>
            <p className="text-[11px] text-slate-500">
              ราคาต้นทุน + ราคาออนไลน์ (+20% ถึง +37%)
            </p>
          </div>
        </Link>
        {/* desktop: full inline row */}
        <div className="hidden flex-wrap items-center gap-1 text-sm sm:flex">
          <Link
            href="/catalog/orders"
            className="relative mr-1 shrink-0 whitespace-nowrap rounded-full bg-brand-900 px-3.5 py-2 font-semibold text-white transition hover:bg-brand-800"
          >
            ออเดอร์
            {pendingCount > 0 && (
              <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-red-600 px-1 text-xs font-bold text-white">
                {pendingCount}
              </span>
            )}
          </Link>
          <Link href="/catalog/sales" className={navBtn}>
            รายงานการขาย
          </Link>
          {role === "admin" && (
            <Link href="/catalog/users" className={navBtn}>
              จัดการผู้ใช้
            </Link>
          )}
          {role === "admin" && (
            <Link href="/catalog/rag-logs" className={navBtn}>
              RAG log
            </Link>
          )}
          <Link href="/" className={navBtn}>
            หน้าร้าน
          </Link>
          <span className="mx-2 h-5 w-px bg-slate-200" aria-hidden="true" />
          <span className="shrink-0 whitespace-nowrap px-1 text-slate-500">{username}</span>
          <button onClick={() => signOut({ callbackUrl: "/login" })} className={navBtn}>
            ออกจากระบบ
          </button>
        </div>

        {/* mobile: ออเดอร์ (has the pending badge, most time-critical) stays
            visible; everything else collapses behind a hamburger so the
            catalog itself isn't pushed below 3 rows of nav buttons. */}
        <div className="flex items-center gap-2 text-sm sm:hidden">
          <Link
            href="/catalog/orders"
            className="relative shrink-0 whitespace-nowrap rounded-full bg-brand-900 px-3.5 py-2 font-semibold text-white"
          >
            ออเดอร์
            {pendingCount > 0 && (
              <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-red-600 px-1 text-xs font-bold text-white">
                {pendingCount}
              </span>
            )}
          </Link>
          <button
            onClick={() => setNavOpen((v) => !v)}
            aria-label="เมนู"
            aria-expanded={navOpen}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-lg text-slate-600 hover:bg-slate-100"
          >
            {navOpen ? "✕" : "☰"}
          </button>
        </div>
      </header>

      {navOpen && (
        <div className="mt-2 flex flex-col gap-1 rounded-2xl border border-slate-200 bg-white p-2 text-sm shadow-card sm:hidden">
          <Link
            href="/catalog/sales"
            onClick={() => setNavOpen(false)}
            className="rounded-md px-3 py-2.5 hover:bg-slate-100"
          >
            รายงานการขาย
          </Link>
          {role === "admin" && (
            <Link
              href="/catalog/users"
              onClick={() => setNavOpen(false)}
              className="rounded-md px-3 py-2.5 hover:bg-slate-100"
            >
              จัดการผู้ใช้
            </Link>
          )}
          {role === "admin" && (
            <Link
              href="/catalog/rag-logs"
              onClick={() => setNavOpen(false)}
              className="rounded-md px-3 py-2.5 hover:bg-slate-100"
            >
              RAG log
            </Link>
          )}
          <Link
            href="/"
            onClick={() => setNavOpen(false)}
            className="rounded-md px-3 py-2.5 hover:bg-slate-100"
          >
            หน้าร้าน
          </Link>
          <div className="border-t border-slate-100 pt-1">
            <span className="block px-3 py-1.5 text-slate-500">ผู้ใช้: {username}</span>
            <button
              onClick={() => signOut({ callbackUrl: "/login" })}
              className="w-full rounded-md px-3 py-2.5 text-left hover:bg-slate-100"
            >
              ออกจากระบบ
            </button>
          </div>
        </div>
      )}

      {/* sticky — the primary use case is scanning a long list, and scrolling
          back up to re-search every time is the kind of friction that makes
          staff give up and call in. */}
      <div className="sticky top-0 z-20 -mx-4 mb-3 flex flex-wrap items-center gap-2 border-b border-slate-200/70 bg-slate-100/90 px-4 py-2.5 backdrop-blur sm:-mx-6 sm:px-6">
        <div className="relative w-full sm:w-72">
          <SearchIcon className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-base text-slate-400" />
          <input
            placeholder="ค้นหา แบรนด์ / รุ่น / ชื่อ / รายละเอียด..."
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            className={`${ctl} w-full pl-9`}
          />
        </div>
        <select
          value={cat}
          onChange={(e) => {
            setCat(e.target.value);
            setPage(1);
          }}
          className={`${ctl} min-w-0 flex-1 sm:flex-initial`}
        >
          <option value="all">ทุกหมวด</option>
          {categories.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>
        <select
          value={sortBy}
          onChange={(e) => {
            setSortBy(e.target.value);
            setPage(1);
          }}
          className={`${ctl} min-w-0 flex-1 sm:flex-initial`}
        >
          <option value="default">เรียง: ค่าเริ่มต้น</option>
          <option value="price-asc">ราคาหน้าร้าน: ต่ำ→สูง</option>
          <option value="price-desc">ราคาหน้าร้าน: สูง→ต่ำ</option>
          <option value="views-desc">เข้าชมมากสุด</option>
          <option value="brand-az">แบรนด์ A-Z</option>
        </select>
        <button
          onClick={() => setShowMoreFilters((v) => !v)}
          className={
            "rounded-xl border px-3 py-2 text-sm font-medium transition " +
            (activeFilterCount > 0
              ? "border-brand-300 bg-brand-50 text-brand-800"
              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50")
          }
        >
          ตัวกรอง{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""} {showMoreFilters ? "▴" : "▾"}
        </button>
        <label className="hidden items-center gap-1.5 text-sm text-slate-500 sm:ml-auto sm:flex">
          แสดง
          <select
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
            className={ctl}
          >
            {[10, 20, 50, 100].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          /หน้า
        </label>
        <span className="text-sm tabular-nums text-slate-500">
          <span className="font-semibold text-slate-900">{sorted.length}</span> รายการ
        </span>
      </div>

      {showMoreFilters && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <select
            value={supplierFilter}
            onChange={(e) => {
              setSupplierFilter(e.target.value);
              setPage(1);
            }}
            className={`${ctl} min-w-0 flex-1 sm:flex-initial`}
            title="กรองตามแหล่งต้นทุน (ใบราคาที่ใช้คำนวณราคาทุน)"
          >
            <option value="all">ทุกแหล่งต้นทุน</option>
            {suppliers.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className={`${ctl} min-w-0 flex-1 sm:flex-initial`}
          >
            <option value="all">ทุกสถานะ</option>
            <option value="in stock">พร้อมขาย</option>
            <option value="SOLD OUT">SOLD OUT</option>
            <option value="hidden">ไม่แสดงหน้าร้าน</option>
          </select>
          <select
            value={contentFilter}
            onChange={(e) => {
              setContentFilter(e.target.value);
              setPage(1);
            }}
            className={`${ctl} min-w-0 flex-1 sm:flex-initial`}
            title="หารายการที่ยังไม่มีรูป/รายละเอียดหน้าร้าน เพื่อตามไปทำต่อ"
          >
            <option value="all">ข้อมูลหน้าร้าน: ทั้งหมด</option>
            <option value="no-photo">ไม่มีรูป</option>
            <option value="no-desc">ไม่มีรายละเอียด</option>
          </select>
          {activeFilterCount > 0 && (
            <button
              onClick={() => {
                setSupplierFilter("all");
                setStatusFilter("all");
                setContentFilter("all");
                setPage(1);
              }}
              className="px-2 py-2 text-sm font-medium text-brand-700 hover:underline"
            >
              ล้างตัวกรอง
            </button>
          )}
        </div>
      )}

      <details className="mb-3 text-xs text-slate-500">
        <summary className="w-fit cursor-pointer hover:text-slate-700">วิธีแก้ราคาและสถานะ</summary>
        <p className="mt-1 leading-relaxed text-slate-400">
          คลิกราคาทุนเพื่อแก้ (ออนไลน์คำนวณใหม่อัตโนมัติ) · คลิกราคาหน้าร้านเพื่อตั้งราคาเอง
          (เว้นว่าง = กลับไปใช้ราคาอัตโนมัติ) · เลือกสถานะ พร้อมขาย/SOLD OUT/ไม่แสดงหน้าร้าน ได้จาก dropdown · คลิกรูปเพื่อขยาย
        </p>
      </details>
      {error && (
        <p className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      )}

      {sorted.length === 0 && (
        <p className="rounded-2xl border border-slate-200 bg-white px-3 py-12 text-center text-slate-400 shadow-card">
          ไม่พบรายการ
        </p>
      )}

      <div ref={listTopRef} className="scroll-mt-24" />
      {renderPager()}

      {/* mobile card list — the table below scrolls horizontally and doesn't
          work as a thumb-scannable list on a phone, which is the primary way
          staff build a price proposal on-site with no computer. Only one of
          this list / the table is ever mounted (see isMobile above). */}
      {isMobile && paged.length > 0 && (
        <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-card">
          {paged.map((p) => (
            <div key={p.id} className={`flex gap-2 p-3 transition-colors ${selected.has(p.id) ? "bg-brand-50/70" : ""}`}>
              <label className="flex h-11 w-8 shrink-0 items-start justify-center pt-2">
                <input
                  type="checkbox"
                  checked={selected.has(p.id)}
                  onChange={() => toggleSelected(p.id)}
                  className="h-6 w-6 accent-brand-700"
                />
              </label>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={p.image}
                alt={p.model}
                loading="lazy"
                onClick={() => {
                  setSheetSrc(p.image);
                  setSheetName(`${p.brand} ${p.model}`);
                }}
                className="h-14 w-14 shrink-0 cursor-zoom-in rounded-xl border border-slate-100 bg-white object-contain p-0.5"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-brand-600">{p.brand}</div>
                    <div className="truncate font-semibold leading-tight text-slate-900">{p.model}</div>
                    <div className="mt-0.5 text-xs text-slate-400">{p.categoryLabel}</div>
                  </div>
                  <button
                    onClick={() => toggleExpanded(p.id)}
                    title="ต้นทุนดิบ / ยอดเข้าชม / ใบราคา"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                  >
                    {expandedIds.has(p.id) ? "▴" : "▾"}
                  </button>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                  <div>
                    <div className="text-[10px] text-slate-400">ราคาช่าง</div>
                    {editId === p.id && editField === "cost" ? (
                      priceEditor(p)
                    ) : (
                      <button
                        onClick={() => startEdit(p, "cost")}
                        title={supplierTooltip(p.supplier)}
                        className={`${editablePrice} font-medium text-slate-700`}
                      >
                        {baht(p.priceMember)}
                        {editCue}
                      </button>
                    )}
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">ราคาหน้าร้าน</div>
                    {editId === p.id && editField === "public" ? (
                      priceEditor(p)
                    ) : (
                      <button
                        onClick={() => startEdit(p, "public")}
                        title={
                          p.publicPriceOverride === null
                            ? "ราคาอัตโนมัติ — คลิกเพื่อตั้งราคาเอง"
                            : "ตั้งราคาเอง — คลิกเพื่อแก้ (เว้นว่าง = อัตโนมัติ)"
                        }
                        className={`${editablePrice} font-bold ${
                          p.publicPriceOverride !== null ? "text-brand-700" : "text-slate-900"
                        }`}
                      >
                        {baht(p.publicPrice)}
                        {editCue}
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-1.5">
                  <select
                    value={p.status}
                    onChange={(e) => setStatus(p, e.target.value)}
                    disabled={togglingId === p.id}
                    title="พร้อมขาย = ปกติ · SOLD OUT = ยังโชว์หน้าร้านแต่ไม่มีราคา/ซื้อไม่ได้ · ไม่แสดงหน้าร้าน = หายจากหน้าร้านเลย"
                    className={statusPillClass(p.status)}
                  >
                    <option value="in stock">พร้อมขาย</option>
                    <option value="SOLD OUT">SOLD OUT</option>
                    <option value="hidden">ไม่แสดงหน้าร้าน</option>
                  </select>
                </div>

                {expandedIds.has(p.id) && (
                  <div className="mt-2 space-y-1 border-t border-slate-100 pt-2 text-xs text-slate-500">
                    <div>
                      ต้นทุนดิบ:{" "}
                      <span className={`mx-1 rounded px-1 text-[10px] ${supplierBadgeClass(p.supplier)}`}>
                        {p.supplier}
                      </span>
                      {editId === p.id && editField === "rawcost" ? (
                        priceEditor(p)
                      ) : (
                        <button
                          onClick={() => startEdit(p, "rawcost")}
                          title={`ต้นทุนจริงจากใบราคา ${p.supplier} (ก่อน markup) — คลิกเพื่อแก้ตามใบราคาใหม่, ราคาช่างจะคำนวณ markup ให้อัตโนมัติ`}
                          className={`${editablePrice} font-medium`}
                        >
                          {baht(rawCostFor(p, p.supplier))}
                          {editCue}
                        </button>
                      )}
                    </div>
                    <div>ช่วงราคาออนไลน์: {baht(p.onlineMin)}–{baht(p.onlineMax)}</div>
                    <div>👁 เข้าชม {baht(p.viewCount)}</div>
                    <div className="flex items-center gap-1">
                      {p.sourceFile.toLowerCase().endsWith(".jpg") ? (
                        <button
                          onClick={() => {
                            setSheetSrc(`/api/sheets/${p.sourceFile}`);
                            setSheetName(`${p.sourceFile} — ${p.sheetDate}`);
                          }}
                          title="คลิกดูใบราคา (มีวันที่ในรูป)"
                          className="text-sky-600 underline hover:text-sky-800"
                        >
                          🧾 ดูใบ
                        </button>
                      ) : (
                        <span title="ที่มา: ไฟล์ pricelist ของผู้แทนจำหน่าย ไม่มีรูปใบราคา" className="text-slate-400">
                          🧾 {p.sourceFile}
                        </span>
                      )}
                      <span className="text-slate-400">({p.sheetDate})</span>
                    </div>
                  </div>
                )}

                {(() => {
                  const doc = productDoc(p.brand, p.model);
                  if (!doc) return null;
                  return (
                    <details className="mt-1.5">
                      <summary className="cursor-pointer text-xs text-brand-600 hover:text-brand-800">
                        {doc.tagline}
                      </summary>
                      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-slate-500">
                        {doc.specs.map((s, i) => (
                          <li key={i}>{s}</li>
                        ))}
                      </ul>
                    </details>
                  );
                })()}
              </div>
            </div>
          ))}
        </div>
      )}

      {!isMobile && (
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-card">
        <table className="w-full border-collapse text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
            <tr>
              <th className="px-3 py-2.5 text-center">
                <input
                  type="checkbox"
                  checked={paged.length > 0 && paged.every((p) => selected.has(p.id))}
                  onChange={toggleSelectAllVisible}
                  title="เลือกทั้งหมดในหน้านี้"
                  className="h-4 w-4 cursor-pointer align-middle accent-brand-700"
                />
              </th>
              <th className="px-2 py-2.5 text-left font-medium">รูป</th>
              <th className="px-3 py-2.5 text-left font-medium">สินค้า</th>
              <th className="px-3 py-2.5 text-left font-medium">รายละเอียด</th>
              <th className="px-3 py-2.5 text-right font-medium">
                ราคาช่าง
                <div className="text-[10px] font-normal text-slate-400">ต้นทุน + markup = ราคาขายช่าง</div>
              </th>
              <th className="px-3 py-2.5 text-right font-medium">ช่วงราคาออนไลน์</th>
              <th className="px-3 py-2.5 text-right font-medium">ราคาหน้าร้าน</th>
              <th className="px-3 py-2.5 text-left font-medium">สถานะ</th>
              <th className="px-2 py-2.5 text-center">
                <span className="sr-only">รายละเอียดเพิ่มเติม</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {paged.map((p) => (
              <Fragment key={p.id}>
              <tr className={`border-t border-slate-100 transition-colors ${selected.has(p.id) ? "bg-brand-50/70" : "hover:bg-slate-50"}`}>
                <td className="px-3 py-1.5 text-center">
                  <input
                    type="checkbox"
                    checked={selected.has(p.id)}
                    onChange={() => toggleSelected(p.id)}
                    className="h-4 w-4 cursor-pointer align-middle accent-brand-700"
                  />
                </td>
                <td className="px-2 py-1">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={p.image}
                    alt={p.model}
                    loading="lazy"
                    onClick={() => {
                      setSheetSrc(p.image);
                      setSheetName(`${p.brand} ${p.model}`);
                    }}
                    className="h-12 w-12 cursor-zoom-in rounded-lg border border-slate-100 bg-white object-contain p-0.5"
                  />
                </td>
                <td className="px-3 py-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-brand-600">{p.brand}</div>
                  <div className="font-semibold leading-tight text-slate-900">{p.model}</div>
                  <div className="mt-0.5 text-xs text-slate-400">{p.categoryLabel}</div>
                </td>
                <td className="px-3 py-2 text-slate-600">
                  {p.name}
                  {p.note && (
                    <span className="ml-1 text-amber-600" title={p.note}>
                      ⚠️
                    </span>
                  )}
                  {(() => {
                    const doc = productDoc(p.brand, p.model);
                    if (!doc) {
                      return (
                        <div className="mt-0.5 text-xs text-slate-400">
                          ไม่มีรายละเอียดหน้าร้าน
                        </div>
                      );
                    }
                    return (
                      <details className="mt-0.5">
                        <summary className="cursor-pointer text-xs text-brand-600 hover:text-brand-800">
                          {doc.tagline}
                        </summary>
                        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-slate-500">
                          {doc.specs.map((s, i) => (
                            <li key={i}>{s}</li>
                          ))}
                        </ul>
                      </details>
                    );
                  })()}
                </td>
                <td className="px-3 py-2 text-right">
                  {editId === p.id && editField === "cost" ? (
                    priceEditor(p)
                  ) : (
                    <button
                      onClick={() => startEdit(p, "cost")}
                      title={supplierTooltip(p.supplier)}
                      className={`${editablePrice} font-medium text-slate-700`}
                    >
                      {baht(p.priceMember)}
                    </button>
                  )}
                  {p.supplierCosts && Object.keys(p.supplierCosts).length > 1 && (
                    <details className="mt-0.5 text-left">
                      <summary className="cursor-pointer text-[11px] text-slate-400 hover:text-slate-600">
                        ต้นทุน {Object.keys(p.supplierCosts).length} แหล่ง ▾
                      </summary>
                      <table className="mt-1 border-collapse text-[11px]">
                        <thead>
                          <tr className="text-slate-400">
                            <th className="pr-2 text-left font-normal">แหล่ง</th>
                            <th className="pr-2 text-right font-normal">ต้นทุน</th>
                            <th className="pr-2 text-right font-normal">ราคาช่าง</th>
                            <th className="text-right font-normal">หน้าร้าน</th>
                          </tr>
                        </thead>
                        <tbody>
                          {Object.entries(p.supplierCosts).map(([sup, cost]) => {
                            const { onlineMin, onlineMax } = onlinePrices(cost);
                            return (
                              <tr key={sup}>
                                <td className="pr-2 text-left">{sup}</td>
                                <td className="pr-2 text-right">{baht(cost)}</td>
                                <td className="pr-2 text-right">{baht(sellPrice(cost, sup))}</td>
                                <td className="whitespace-nowrap text-right">
                                  {baht(onlineMin)}–{baht(onlineMax)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </details>
                  )}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-slate-500">
                  {baht(p.onlineMin)}–{baht(p.onlineMax)}
                </td>
                <td className="px-3 py-2 text-right">
                  {editId === p.id && editField === "public" ? (
                    priceEditor(p)
                  ) : (
                    <button
                      onClick={() => startEdit(p, "public")}
                      title={
                        p.publicPriceOverride === null
                          ? "ราคาอัตโนมัติ — คลิกเพื่อตั้งราคาเอง"
                          : "ตั้งราคาเอง — คลิกเพื่อแก้ (เว้นว่าง = อัตโนมัติ)"
                      }
                      className={`${editablePrice} font-bold ${
                        p.publicPriceOverride !== null ? "text-brand-700" : "text-slate-900"
                      }`}
                    >
                      {baht(p.publicPrice)}
                      {p.publicPriceOverride !== null && (
                        <span className="ml-1 text-[10px] font-medium text-brand-600">●แก้เอง</span>
                      )}
                    </button>
                  )}
                  {p.supplierCosts && Object.keys(p.supplierCosts).length > 1 && (
                    <div className="mt-0.5 flex items-center justify-end gap-1 text-[11px] text-slate-400">
                      แหล่งราคา
                      <select
                        value={p.publicPriceSupplier ?? ""}
                        onChange={(e) => setPublicPriceSupplier(p, e.target.value)}
                        disabled={p.publicPriceOverride !== null}
                        title={
                          p.publicPriceOverride !== null
                            ? "ตั้งราคาเองอยู่ — ล้างราคาเองก่อนถึงจะเลือกแหล่งได้"
                            : "เลือกว่าราคาหน้าร้านคำนวณจากต้นทุนของที่ไหน"
                        }
                        className="rounded border border-slate-300 px-1 py-0.5 text-slate-600 outline-none disabled:opacity-50"
                      >
                        <option value="">อัตโนมัติ (CMIT ก่อน)</option>
                        {Object.keys(p.supplierCosts).map((sup) => (
                          <option key={sup} value={sup}>{sup}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </td>
                <td className="px-3 py-2">
                  <select
                    value={p.status}
                    onChange={(e) => setStatus(p, e.target.value)}
                    disabled={togglingId === p.id}
                    title="พร้อมขาย = ปกติ · SOLD OUT = ยังโชว์หน้าร้านแต่ไม่มีราคา/ซื้อไม่ได้ · ไม่แสดงหน้าร้าน = หายจากหน้าร้านเลย"
                    className={statusPillClass(p.status)}
                  >
                    <option value="in stock">พร้อมขาย</option>
                    <option value="SOLD OUT">SOLD OUT</option>
                    <option value="hidden">ไม่แสดงหน้าร้าน</option>
                  </select>
                </td>
                <td className="px-2 py-1 text-center">
                  <button
                    onClick={() => toggleExpanded(p.id)}
                    title="ต้นทุนดิบ / ยอดเข้าชม / ใบราคา"
                    className="rounded px-1.5 py-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                  >
                    {expandedIds.has(p.id) ? "▴" : "▾"}
                  </button>
                </td>
              </tr>
              {expandedIds.has(p.id) && (
                <tr className="border-t border-slate-100 bg-slate-50 text-xs text-slate-500">
                  <td />
                  <td colSpan={8} className="px-3 py-2">
                    <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
                      <span>
                        ต้นทุนดิบ:{" "}
                        <span className={`mx-1 rounded px-1 text-[10px] ${supplierBadgeClass(p.supplier)}`}>
                          {p.supplier}
                        </span>
                        {editId === p.id && editField === "rawcost" ? (
                          priceEditor(p)
                        ) : (
                          <button
                            onClick={() => startEdit(p, "rawcost")}
                            title={`ต้นทุนจริงจากใบราคา ${p.supplier} (ก่อน markup) — คลิกเพื่อแก้ตามใบราคาใหม่, ราคาช่างจะคำนวณ markup ให้อัตโนมัติ`}
                            className={`${editablePrice} font-medium`}
                          >
                            {baht(rawCostFor(p, p.supplier))}
                          </button>
                        )}
                      </span>
                      <span>👁 เข้าชม {baht(p.viewCount)}</span>
                      <span className="flex items-center gap-1">
                        {p.sourceFile.toLowerCase().endsWith(".jpg") ? (
                          <button
                            onClick={() => {
                              setSheetSrc(`/api/sheets/${p.sourceFile}`);
                              setSheetName(`${p.sourceFile} — ${p.sheetDate}`);
                            }}
                            title="คลิกดูใบราคา (มีวันที่ในรูป)"
                            className="text-sky-600 underline hover:text-sky-800"
                          >
                            🧾 ดูใบ
                          </button>
                        ) : (
                          <span
                            title="ที่มา: ไฟล์ pricelist ของผู้แทนจำหน่าย ไม่มีรูปใบราคา"
                            className="text-slate-400"
                          >
                            🧾 {p.sourceFile}
                          </span>
                        )}
                        <span className="text-slate-400">({p.sheetDate})</span>
                      </span>
                    </div>
                  </td>
                </tr>
              )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      )}

      {renderPager()}

      {sheetSrc && (
        <div
          onClick={() => setSheetSrc(null)}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/70 p-4"
        >
          <div className="mb-2 flex items-center gap-3 text-sm text-white">
            <span>{sheetName}</span>
            <button
              onClick={() => setSheetSrc(null)}
              className="rounded bg-white/20 px-3 py-1 hover:bg-white/30"
            >
              ปิด ✕
            </button>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={sheetSrc}
            alt={sheetName}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[85vh] max-w-full rounded-lg bg-white object-contain shadow-2xl"
          />
        </div>
      )}

      {selected.size > 0 && !showSummary && (
        // sticky, not fixed: the bar has to occupy layout space so it can't
        // cover the pager at the end of the list, however many lines it wraps to.
        <div className="sticky bottom-3 z-40 mx-auto mt-3 flex w-fit max-w-full flex-wrap items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2.5 shadow-lift">
          <span className="px-1 text-sm font-medium tabular-nums text-slate-700">
            เลือก {selected.size} รายการ
          </span>
          <button
            onClick={() => setShowSummary(true)}
            className="rounded-xl bg-brand-900 px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-brand-800"
          >
            สร้างใบเสนอราคา
          </button>
          <select
            value=""
            disabled={bulkStatusUpdating}
            aria-label="เปลี่ยนสถานะรายการที่เลือก"
            onChange={(e) => {
              if (e.target.value) bulkSetStatus(e.target.value);
              e.target.value = "";
            }}
            className={`${ctl} disabled:opacity-50`}
          >
            <option value="" disabled>
              {bulkStatusUpdating ? "กำลังบันทึก…" : "เปลี่ยนสถานะ…"}
            </option>
            <option value="in stock">พร้อมขาย</option>
            <option value="SOLD OUT">SOLD OUT</option>
            <option value="hidden">ไม่แสดงหน้าร้าน</option>
          </select>
          <button
            onClick={() => setSelected(new Set())}
            className="rounded-xl px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-100"
          >
            ล้าง
          </button>
        </div>
      )}

      {showSummary && (
        <div className="fixed inset-0 z-50 flex flex-col bg-brand-950/60 backdrop-blur-sm sm:p-6">
          <div className="flex h-full w-full flex-1 flex-col overflow-hidden bg-white sm:mx-auto sm:h-auto sm:max-w-2xl sm:rounded-2xl sm:shadow-lift">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <h2 className="font-semibold">สรุปก่อนสร้างใบเสนอราคา ({selected.size} รายการ)</h2>
              <button onClick={() => setShowSummary(false)} className="text-slate-500 hover:text-slate-800">
                ✕
              </button>
            </div>
            {(() => {
              const includedCount = [...selected].filter((id) => !adjustExcluded.has(id)).length;
              const canAdjust = includedCount > 0 && Number(adjustAmount) > 0;
              const adjustBtn =
                "rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm font-semibold text-brand-800 transition enabled:hover:bg-brand-50 disabled:opacity-40";
              return (
                <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
                  <span className="text-sm font-medium text-slate-700">ปรับราคาในใบนี้</span>
                  <input
                    type="number"
                    min={0}
                    value={adjustAmount}
                    onChange={(e) => setAdjustAmount(e.target.value)}
                    aria-label="จำนวนเงินที่ปรับ"
                    className={`${ctl} w-20 text-right tabular-nums`}
                  />
                  <span className="text-sm text-slate-500">บาท</span>
                  <button onClick={() => adjustDraftPrices(-1)} disabled={!canAdjust} className={adjustBtn}>
                    − ลด
                  </button>
                  <button onClick={() => adjustDraftPrices(1)} disabled={!canAdjust} className={adjustBtn}>
                    + เพิ่ม
                  </button>
                  <span className="ml-auto text-xs tabular-nums text-slate-500">
                    เลือกปรับ {includedCount}/{selected.size} รายการ
                  </span>
                  <button
                    onClick={() => setAdjustExcluded(includedCount > 0 ? new Set(selected) : new Set())}
                    className="text-xs font-medium text-brand-700 hover:underline"
                  >
                    {includedCount > 0 ? "ไม่เลือกเลย" : "เลือกทั้งหมด"}
                  </button>
                  <p className="w-full text-[11px] text-slate-400">
                    ติ๊กสินค้าที่จะปรับด้านล่าง · ปรับ
                    {priceDisplay === "member" ? "ราคาช่าง" : priceDisplay === "public" ? "ราคาหน้าร้าน" : "ทั้งสองราคา"}
                    {" "}· มีผลเฉพาะใบนี้ ไม่บันทึกลงระบบ
                  </p>
                </div>
              );
            })()}
            <div className="flex-1 overflow-y-auto px-4 py-3">
              {items
                .filter((p) => selected.has(p.id))
                .map((p) => (
                  <div key={p.id} className="flex flex-col gap-2 border-b border-slate-100 py-2 sm:flex-row sm:items-center sm:gap-3">
                    <div className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        checked={!adjustExcluded.has(p.id)}
                        onChange={() => toggleAdjustItem(p.id)}
                        aria-label={`ปรับราคา ${p.brand} ${p.model}`}
                        title="ติ๊ก = รวมในการปรับราคาด้านบน"
                        className="h-5 w-5 shrink-0 cursor-pointer accent-brand-700"
                      />
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.image} alt={p.model} className="h-10 w-10 shrink-0 rounded border border-slate-200 object-contain" />
                      <div className="flex-1 text-sm font-medium">{p.brand} {p.model}</div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                      <label className="flex items-center gap-1 text-xs text-slate-500">
                        จำนวน
                        <input
                          type="number"
                          min={1}
                          value={qty[p.id] ?? "1"}
                          onChange={(e) => setQty((prev) => ({ ...prev, [p.id]: e.target.value }))}
                          className="w-14 rounded border border-slate-300 px-2 py-1 text-right text-sm outline-none focus:border-slate-500"
                        />
                      </label>
                      {(priceDisplay === "member" || priceDisplay === "both") && (
                        <>
                          {supplierOptions(p).length > 1 && (
                            <select
                              value={costSupplier[p.id] ?? p.supplier}
                              onChange={(e) => pickCostSupplier(p, e.target.value)}
                              className="rounded border border-slate-300 px-1 py-1 text-xs text-slate-600 outline-none focus:border-slate-500"
                              title="เลือกราคาจากที่รับมา"
                            >
                              {supplierOptions(p).map((sup) => (
                                <option key={sup} value={sup}>{sup}</option>
                              ))}
                            </select>
                          )}
                          <div className="text-xs text-slate-400">
                            ต้นทุน {baht(rawCostFor(p, costSupplier[p.id] ?? p.supplier))}
                          </div>
                          <label className="flex flex-1 items-center gap-1 text-xs text-slate-500 sm:flex-initial">
                            ราคาช่าง
                            <input
                              type="number"
                              min={0}
                              value={draftMember[p.id] ?? p.priceMember ?? ""}
                              onChange={(e) => setDraftMember((prev) => ({ ...prev, [p.id]: e.target.value }))}
                              className="w-full min-w-0 flex-1 rounded border border-slate-300 px-2 py-1 text-right text-sm text-rose-600 outline-none focus:border-slate-500 sm:w-24 sm:flex-initial"
                            />
                          </label>
                        </>
                      )}
                      {(priceDisplay === "public" || priceDisplay === "both") && (
                        <label className="flex flex-1 items-center gap-1 text-xs text-slate-500 sm:flex-initial">
                          ราคาหน้าร้าน
                          <input
                            type="number"
                            min={0}
                            value={draftPublic[p.id] ?? p.publicPrice ?? ""}
                            onChange={(e) => setDraftPublic((prev) => ({ ...prev, [p.id]: e.target.value }))}
                            className="w-full min-w-0 flex-1 rounded border border-slate-300 px-2 py-1 text-right text-sm text-emerald-700 outline-none focus:border-slate-500 sm:w-24 sm:flex-initial"
                          />
                        </label>
                      )}
                      <button
                        onClick={() => toggleSelected(p.id)}
                        className="text-slate-400 hover:text-rose-600"
                        title="ลบรายการนี้ออกจากใบเสนอราคา"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                ))}

              {customItems.length > 0 && (
                <div className="mt-2 border-t border-slate-100 pt-2">
                  <div className="mb-1 text-xs font-semibold text-slate-500">
                    รายการเพิ่มเติม (ค่าแรง/บริการ)
                  </div>
                  {customItems.map((c) => (
                    <div key={c.key} className="flex flex-wrap items-center gap-2 py-1">
                      <input
                        type="text"
                        value={c.label}
                        onChange={(e) => updateCustomItem(c.key, { label: e.target.value })}
                        className="flex-1 rounded border border-slate-300 px-2 py-1 text-sm outline-none focus:border-slate-500"
                      />
                      <input
                        type="number"
                        min={1}
                        value={c.qty}
                        onChange={(e) => updateCustomItem(c.key, { qty: e.target.value })}
                        title="จำนวน"
                        className="w-16 rounded border border-slate-300 px-2 py-1 text-right text-sm outline-none focus:border-slate-500"
                      />
                      <span className="text-xs text-slate-400">{c.unit} ×</span>
                      <input
                        type="number"
                        min={0}
                        value={c.unitPrice}
                        onChange={(e) => updateCustomItem(c.key, { unitPrice: e.target.value })}
                        title="ราคาต่อหน่วย — แก้ตรงนี้เพื่อขึ้นราคาสำหรับใบนี้"
                        className="w-24 rounded border border-slate-300 px-2 py-1 text-right text-sm outline-none focus:border-slate-500"
                      />
                      <button
                        onClick={() => removeCustomItem(c.key)}
                        className="text-slate-400 hover:text-rose-600"
                        title="ลบรายการนี้"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="mt-2 flex flex-wrap gap-2">
                {LABOR_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    onClick={() => addCustomItem(preset)}
                    className="rounded border border-dashed border-slate-300 px-2 py-1 text-xs text-slate-600 hover:border-indigo-400 hover:text-indigo-700"
                  >
                    ＋ {preset.label} ({preset.defaultPrice} บาท/{preset.unit})
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3 border-t border-slate-200 px-4 py-2 text-sm">
              {(priceDisplay === "member" || priceDisplay === "both") && (
                <span className="font-semibold text-rose-600">
                  รวมราคาช่าง: {baht(proposalTotals.member)} บาท
                </span>
              )}
              {(priceDisplay === "public" || priceDisplay === "both") && (
                <span className="font-semibold text-emerald-700">
                  รวมราคาหน้าร้าน: {baht(proposalTotals.public)} บาท
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3 border-t border-slate-200 px-4 py-3">
              <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">
                <label className="flex items-center gap-1 text-sm">
                  <input
                    type="radio"
                    name="priceDisplay"
                    checked={priceDisplay === "member"}
                    onChange={() => setPriceDisplay("member")}
                  />
                  ราคาช่าง
                </label>
                <label className="flex items-center gap-1 text-sm">
                  <input
                    type="radio"
                    name="priceDisplay"
                    checked={priceDisplay === "public"}
                    onChange={() => setPriceDisplay("public")}
                  />
                  ราคาหน้าร้าน
                </label>
                <label className="flex items-center gap-1 text-sm">
                  <input
                    type="radio"
                    name="priceDisplay"
                    checked={priceDisplay === "both"}
                    onChange={() => setPriceDisplay("both")}
                  />
                  ทั้งสอง
                </label>
              </div>
              <button
                onClick={() => generateProposal("pdf")}
                disabled={generating !== null}
                className="flex-1 rounded-xl bg-brand-900 px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-brand-800 disabled:opacity-50 sm:flex-initial"
              >
                {generating === "pdf" ? "กำลังสร้าง…" : "ดาวน์โหลด PDF"}
              </button>
              <button
                onClick={() => generateProposal("png")}
                disabled={generating !== null}
                className="flex-1 rounded-xl border border-brand-200 bg-white px-3.5 py-2 text-sm font-semibold text-brand-800 transition hover:bg-brand-50 disabled:opacity-50 sm:flex-initial"
              >
                {generating === "png" ? "กำลังสร้าง…" : "ดาวน์โหลด PNG"}
              </button>
            </div>
          </div>
        </div>
      )}

      {pngPages && (
        <div className="fixed inset-0 z-50 flex flex-col bg-brand-950/60 backdrop-blur-sm sm:p-6">
          <div className="flex h-full w-full flex-1 flex-col overflow-hidden bg-white sm:mx-auto sm:h-auto sm:max-w-2xl sm:rounded-2xl sm:shadow-lift">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <h2 className="font-semibold">ใบเสนอราคา ({pngPages.length} รูป)</h2>
              <button onClick={closePngPages} className="text-slate-500 hover:text-slate-800">
                ✕
              </button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto bg-slate-100 px-4 py-3">
              <p className="text-xs text-slate-500">กดค้างที่รูปเพื่อบันทึกทีละรูปได้</p>
              {pngPages.map((page, i) => (
                <div key={page.url} className="space-y-1">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={page.url} alt={`หน้า ${i + 1}`} className="w-full rounded border border-slate-300 bg-white" />
                  <button
                    onClick={() => downloadPngPage(page)}
                    className="text-xs text-sky-700 hover:underline"
                  >
                    ⬇ ดาวน์โหลดหน้า {i + 1}
                  </button>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-3 border-t border-slate-200 px-4 py-3">
              {canSharePngs && (
                <button
                  onClick={sharePngPages}
                  className="flex-1 rounded-md bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
                >
                  📤 แชร์ / บันทึกรูปทั้งหมด
                </button>
              )}
              <button
                onClick={() => pngPages.forEach(downloadPngPage)}
                className="flex-1 rounded-md bg-sky-600 px-3 py-2 text-sm font-semibold text-white hover:bg-sky-700"
              >
                ⬇ ดาวน์โหลดทั้งหมด
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
