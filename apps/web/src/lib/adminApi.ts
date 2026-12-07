"use client";

import { API_URL, type Product, type Collection, type ContentBlock, type StaticPage } from "@/lib/api";
import { tokenStorage } from "@/lib/auth";

function requireToken(): string {
  const t = tokenStorage.read();
  if (!t) throw new Error("Not authenticated");
  return t;
}

export async function adminFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${requireToken()}`);
  if (init.body && !headers.has("Content-Type") && !(init.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(`${API_URL}${path}`, { cache: "no-store", ...init, headers });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(extractAdminError(text, res.status, init.method ?? "GET", path));
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/**
 * Turns an API error response into a readable message. Handles our server's
 * { error, detail, traceId } shape and ASP.NET ProblemDetails validation
 * ({ errors: { field: [...] } }), falling back to the raw text / status.
 */
function extractAdminError(text: string, status: number, method: string, path: string): string {
  try {
    const j = JSON.parse(text) as {
      detail?: string; error?: string; title?: string; message?: string;
      traceId?: string; errors?: Record<string, string[]>;
    };
    if (j.errors && typeof j.errors === "object") {
      const msgs = Object.values(j.errors).flat();
      if (msgs.length) return msgs.join(" ");
    }
    const msg = j.detail || j.error || j.title || j.message;
    if (msg) return j.traceId ? `${msg} (traceId ${j.traceId})` : msg;
  } catch {
    // not JSON — fall through
  }
  // 413 comes straight from the server's request-size guard with an empty
  // body, so translate it instead of showing a bare status code.
  if (status === 413) {
    return "This file is too large for the server to accept. Try a smaller file.";
  }
  return text || `${method} ${path} failed (${status})`;
}

// Products
export type AdminProductListItem = {
  slug: string;
  title: string;
  excerpt: string;
  priceCents: number;
  compareAtPriceCents: number | null;
  available: boolean;
  productType: string;
  status: "published" | "draft" | "scheduled" | "out_of_stock";
  tags: string[];
  collectionSlugs: string[];
  primaryImage: string | null;
  publishedAt: string | null;
  updatedAt: string;
};
export type AdminProductListResponse = {
  items: AdminProductListItem[];
  total: number;
  page: number;
  pageSize: number;
};
export type AdminProductListQuery = {
  q?: string;
  format?: string[];
  status?: string[];
  collection?: string[];
  tag?: string[];
  sort?: "title_asc" | "title_desc" | "price_asc" | "price_desc" | "updated_asc" | "updated_desc";
  page?: number;
  pageSize?: number;
};

function csv(values: string[] | undefined): string | undefined {
  return values && values.length > 0 ? values.join(",") : undefined;
}

export const adminListProducts = (query: AdminProductListQuery = {}) => {
  const p = new URLSearchParams();
  if (query.q) p.set("q", query.q);
  const f = csv(query.format); if (f) p.set("format", f);
  const s = csv(query.status); if (s) p.set("status", s);
  const c = csv(query.collection); if (c) p.set("collection", c);
  const t = csv(query.tag); if (t) p.set("tag", t);
  if (query.sort) p.set("sort", query.sort);
  p.set("page", String(query.page ?? 1));
  p.set("pageSize", String(query.pageSize ?? 25));
  return adminFetch<AdminProductListResponse>(`/api/admin/products?${p}`);
};

export async function adminListAllProducts(): Promise<AdminProductListItem[]> {
  const pageSize = 100;
  const first = await adminListProducts({ page: 1, pageSize, sort: "title_asc" });
  const items = [...first.items];
  const totalPages = Math.ceil(first.total / Math.max(1, first.pageSize));
  for (let page = 2; page <= totalPages; page++) {
    const response = await adminListProducts({ page, pageSize, sort: "title_asc" });
    items.push(...response.items);
  }
  return items;
}

export type AdminProductBulkAction =
  | "publish" | "unpublish" | "mark-available" | "mark-unavailable"
  | "delete" | "add-to-collection" | "remove-from-collection";

export const adminBulkProducts = (body: {
  slugs: string[];
  action: AdminProductBulkAction;
  payload?: { collectionSlug?: string };
}) =>
  adminFetch<{ updated: number; missing: string[] }>("/api/admin/products/bulk", {
    method: "POST",
    body: JSON.stringify(body),
  });

export const adminDuplicateProduct = (slug: string) =>
  adminFetch<Product>(`/api/admin/products/${slug}/duplicate`, { method: "POST" });

export const adminListProductTags = () =>
  adminFetch<string[]>("/api/admin/products/tags");

export type AdminProductCsvImportMode = "create" | "upsert";
export type AdminProductCsvImportRow = {
  rowNumber: number;
  slug: string;
  title: string;
  action: "create" | "update" | "invalid";
  errors: string[];
};
export type AdminProductCsvImportResponse = {
  valid: boolean;
  dryRun: boolean;
  mode: AdminProductCsvImportMode;
  totalRows: number;
  createCount: number;
  updateCount: number;
  importedCount: number;
  errors: string[];
  rows: AdminProductCsvImportRow[];
};

export const adminImportProductsCsv = (
  file: File,
  mode: AdminProductCsvImportMode,
  dryRun: boolean,
) => {
  const form = new FormData();
  form.append("file", file);
  const query = new URLSearchParams({ mode, dryRun: String(dryRun) });
  const path = `/api/admin/products/import?${query}`;
  const headers = new Headers({ Authorization: `Bearer ${requireToken()}` });
  return fetch(`${API_URL}${path}`, {
    method: "POST", body: form, headers, cache: "no-store",
  }).then(async (response) => {
    if (response.ok || response.status === 422)
      return (await response.json()) as AdminProductCsvImportResponse;
    const text = await response.text().catch(() => "");
    throw new Error(extractAdminError(text, response.status, "POST", path));
  });
};

export const adminGetProduct = (slug: string) => adminFetch<Product>(`/api/admin/products/${slug}`);
export const adminCreateProduct = (body: AdminProductWriteBody) =>
  adminFetch<Product>("/api/admin/products", { method: "POST", body: JSON.stringify(body) });
export const adminUpdateProduct = (slug: string, body: AdminProductWriteBody) =>
  adminFetch<Product>(`/api/admin/products/${slug}`, { method: "PUT", body: JSON.stringify(body) });
export const adminDeleteProduct = (slug: string) =>
  adminFetch<void>(`/api/admin/products/${slug}`, { method: "DELETE" });
export type AdminProductImageIntent = "gallery" | "asset";
export const adminUploadProductImage = (
  slug: string,
  file: File,
  intent: AdminProductImageIntent = "gallery",
) => {
  const fd = new FormData(); fd.append("file", file);
  const query = intent === "gallery" ? "" : `?intent=${encodeURIComponent(intent)}`;
  return adminFetch<{ url: string }>(`/api/admin/products/${slug}/images${query}`, { method: "POST", body: fd });
};
export const adminDeleteStagedProductAsset = (url: string) => {
  const query = new URLSearchParams({ url });
  return adminFetch<void>(`/api/admin/products/assets?${query}`, { method: "DELETE" });
};
export const adminUploadProductPdf = (slug: string, file: File) => {
  const fd = new FormData(); fd.append("file", file);
  return adminFetch<Product>(`/api/admin/products/${slug}/pdf`, { method: "POST", body: fd });
};

// Collections
export const adminListCollections = () => adminFetch<Collection[]>("/api/admin/collections");
export const adminGetCollection = (slug: string) => adminFetch<Collection>(`/api/admin/collections/${slug}`);
export const adminCreateCollection = (body: AdminCollectionWriteBody) =>
  adminFetch<Collection>("/api/admin/collections", { method: "POST", body: JSON.stringify(body) });
export const adminUpdateCollection = (slug: string, body: AdminCollectionWriteBody) =>
  adminFetch<Collection>(`/api/admin/collections/${slug}`, { method: "PUT", body: JSON.stringify(body) });
export const adminDeleteCollection = (slug: string) =>
  adminFetch<void>(`/api/admin/collections/${slug}`, { method: "DELETE" });
export const adminUploadCollectionHero = (slug: string, file: File) => {
  const fd = new FormData(); fd.append("file", file);
  return adminFetch<{ url: string }>(`/api/admin/collections/${slug}/hero-image`, { method: "POST", body: fd });
};

// Content blocks
export const adminListContent = () => adminFetch<ContentBlock[]>("/api/admin/content");
export const adminGetContent = (key: string) => adminFetch<ContentBlock>(`/api/admin/content/${key}`);
export const adminUpsertContent = (key: string, body: { type: string; data: unknown; sortIndex: number }) =>
  adminFetch<ContentBlock>(`/api/admin/content/${key}`, { method: "PUT", body: JSON.stringify(body) });
export const adminDeleteContent = (key: string) =>
  adminFetch<void>(`/api/admin/content/${key}`, { method: "DELETE" });
export const adminUploadContentImage = (key: string, file: File) => {
  const fd = new FormData(); fd.append("file", file);
  return adminFetch<{ url: string }>(`/api/admin/content/${key}/image`, { method: "POST", body: fd });
};
// Videos are large (up to 1 GB), so use XHR to report upload progress —
// fetch() can't observe request-body progress.
const postVideoForm = (
  path: string,
  form: FormData,
  onProgress?: (sentBytes: number) => void,
) => new Promise<string>((resolve, reject) => {
  const xhr = new XMLHttpRequest();
  xhr.open("POST", `${API_URL}${path}`);
  xhr.setRequestHeader("Authorization", `Bearer ${requireToken()}`);
  xhr.upload.onprogress = (e) => {
    if (e.lengthComputable && onProgress) onProgress(e.loaded);
  };
  xhr.onerror = () => reject(new Error("The upload failed — check your connection and try again."));
  xhr.onload = () => {
    if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.responseText);
    else reject(new Error(extractAdminError(xhr.responseText, xhr.status, "POST", path)));
  };
  xhr.send(form);
});

// The public site sits behind Cloudflare, which rejects request bodies over
// ~100 MB. Files above SINGLE_REQUEST_LIMIT are therefore sent as sequential
// chunks that the API reassembles.
const VIDEO_SINGLE_REQUEST_LIMIT = 80 * 1024 * 1024;
const VIDEO_CHUNK_SIZE = 32 * 1024 * 1024;

export const adminUploadContentVideo = async (
  key: string,
  file: File,
  onProgress?: (fraction: number) => void,
): Promise<{ url: string }> => {
  if (file.size <= VIDEO_SINGLE_REQUEST_LIMIT) {
    const fd = new FormData();
    fd.append("file", file);
    const text = await postVideoForm(
      `/api/admin/content/${key}/video`,
      fd,
      (sent) => onProgress?.(sent / Math.max(1, file.size)),
    );
    return JSON.parse(text) as { url: string };
  }

  const { uploadId } = await adminFetch<{ uploadId: string }>(
    `/api/admin/content/${key}/video/chunk-sessions`,
    { method: "POST" },
  );
  for (let offset = 0; offset < file.size; offset += VIDEO_CHUNK_SIZE) {
    const chunk = file.slice(offset, offset + VIDEO_CHUNK_SIZE);
    const fd = new FormData();
    fd.append("file", chunk, "chunk.bin");
    fd.append("offset", String(offset));
    await postVideoForm(
      `/api/admin/content/${key}/video/chunk-sessions/${uploadId}`,
      fd,
      (sent) => onProgress?.(Math.min(offset + Math.min(sent, chunk.size), file.size) / file.size),
    );
  }
  return adminFetch<{ url: string }>(
    `/api/admin/content/${key}/video/chunk-sessions/${uploadId}/complete`,
    { method: "POST", body: JSON.stringify({ fileName: file.name, contentType: file.type }) },
  );
};

// General upload (used when no entity yet)
export const adminUploadGeneral = (file: File, folder?: string) => {
  const fd = new FormData();
  fd.append("file", file);
  if (folder) fd.append("folder", folder);
  return adminFetch<{ url: string }>("/api/admin/uploads", { method: "POST", body: fd });
};

// Orders + analytics
export type AdminOrder = {
  id: string; email: string; status: string;
  totalCents: number; createdAt: string; paidAt: string | null;
  downloadEmailSentAt: string | null;
  digitalItemCount: number;
  downloadGrantCount: number;
  activeDownloadGrantCount: number;
  expiredDownloadGrantCount: number;
  deliveryStatus: "not_applicable" | "awaiting_payment" | "payment_failed" | "ready_to_send" | "delivered" | "partially_expired" | "expired" | "revoked";
  items: { productSlug: string; title: string; qty: number; unitPriceCents: number }[];
};
export const adminListOrders = (status?: string, page = 1, pageSize = 20, search?: string) => {
  const q = new URLSearchParams();
  if (status) q.set("status", status);
  if (search) q.set("q", search);
  q.set("page", String(page)); q.set("pageSize", String(pageSize));
  return adminFetch<{ items: AdminOrder[]; total: number; page: number; pageSize: number }>(
    `/api/admin/analytics/orders?${q}`,
  );
};
export type AdminProductDownloadDelivery = {
  orderId: string;
  downloadEmailSentAt: string;
  grantCount: number;
  activeGrantCount: number;
  expiredGrantCount: number;
  regeneratedExpiredLinks: boolean;
};
export const adminResendOrderDownloads = (orderId: string) =>
  adminFetch<AdminProductDownloadDelivery>(
    `/api/admin/orders/${encodeURIComponent(orderId)}/resend-downloads`,
    { method: "POST" },
  );
export const adminAnalyticsSummary = () =>
  adminFetch<{
    totalOrders: number; paidOrders: number; totalRevenueCents: number;
    revenueThisMonthCents: number; ordersThisMonth: number;
    last30Days: { date: string; revenueCents: number; orders: number }[];
    topProducts: { productSlug: string; title: string; unitsSold: number; revenueCents: number }[];
  }>("/api/admin/analytics/summary");

export type TrafficCount = { label: string; count: number };
export type AdminTrafficReport = {
  configured: boolean;
  error: string | null;
  days: number;
  from: string;
  to: string;
  visits: number;
  pageViews: number;
  daily: { date: string; visits: number; pageViews: number }[];
  topPages: TrafficCount[];
  sources: TrafficCount[];
  countries: TrafficCount[];
  devices: TrafficCount[];
  freebieSignups: number;
  newSubscribers: number;
  paidOrders: number;
  revenueCents: number;
};

export const adminTraffic = (days: number) =>
  adminFetch<AdminTrafficReport>(`/api/admin/analytics/traffic?days=${days}`);

export type AdminSearchResult = {
  type: "product" | "order" | "customer" | "cms";
  id: string;
  title: string;
  subtitle: string;
  href: string;
};

export const adminQuickSearch = (q: string, limit = 12) => {
  const params = new URLSearchParams({ q, limit: String(limit) });
  return adminFetch<{ items: AdminSearchResult[] }>(`/api/admin/search?${params}`);
};

// Customers + signup audiences
export type AdminPagedResponse<T> = {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
};

export type AdminCustomerListItem = {
  email: string;
  name: string | null;
  registered: boolean;
  orderCount: number;
  lifetimeSpendCents: number;
  lastOrderAt: string | null;
  joinedAt: string | null;
};

export type AdminNotifyMeListItem = {
  id: string;
  email: string;
  productSlug: string;
  productTitle: string | null;
  createdAt: string;
};

export type EmailCampaignStatus = "Draft" | "Sending" | "Sent" | "Skipped";

export type EmailCampaignListItem = {
  id: string;
  kind: "Product" | "Freebie";
  itemSlug: string;
  itemTitle: string;
  status: EmailCampaignStatus;
  subject: string;
  recipientCount: number;
  sentCount: number;
  failedCount: number;
  createdAt: string;
  approvedAt: string | null;
  sentAt: string | null;
};

export type EmailCampaignDetail = EmailCampaignListItem & {
  preheader: string;
  headline: string;
  body: string;
  buttonLabel: string;
  imageUrl: string;
  priceLabel: string | null;
  itemLive: boolean;
  subscriberCount: number;
  skippedCount: number;
};

export type EmailCampaignContent = Pick<
  EmailCampaignDetail,
  "subject" | "preheader" | "headline" | "body" | "buttonLabel"
>;

export type EmailCampaignPreview = { subject: string; preheader: string; html: string; text: string };

const emailCampaignPath = (id: string, action = "") =>
  `/api/admin/email-campaigns/${encodeURIComponent(id)}${action}`;

export const adminListEmailCampaigns = () =>
  adminFetch<{ items: EmailCampaignListItem[]; subscriberCount: number }>("/api/admin/email-campaigns");

export const adminGetEmailCampaign = (id: string) =>
  adminFetch<EmailCampaignDetail>(emailCampaignPath(id));

export const adminPreviewEmailCampaign = (id: string) =>
  adminFetch<EmailCampaignPreview>(emailCampaignPath(id, "/preview"));

export const adminUpdateEmailCampaign = (id: string, content: EmailCampaignContent) =>
  adminFetch<EmailCampaignDetail>(emailCampaignPath(id), {
    method: "PUT",
    body: JSON.stringify(content),
  });

export const adminTestEmailCampaign = (id: string, to: string) =>
  adminFetch<{ ok: true }>(emailCampaignPath(id, "/test"), {
    method: "POST",
    body: JSON.stringify({ to }),
  });

export const adminSendEmailCampaign = (id: string) =>
  adminFetch<{ recipientCount: number }>(emailCampaignPath(id, "/send"), { method: "POST" });

export const adminSkipEmailCampaign = (id: string) =>
  adminFetch<EmailCampaignDetail>(emailCampaignPath(id, "/skip"), { method: "POST" });

export const adminRestoreEmailCampaign = (id: string) =>
  adminFetch<EmailCampaignDetail>(emailCampaignPath(id, "/restore"), { method: "POST" });

export type AdminSubscriberListItem = {
  email: string;
  createdAt: string;
  unsubscribedAt: string | null;
};

function adminAudienceQuery(q: string | undefined, page: number, pageSize: number): string {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  return params.toString();
}

export const adminListCustomers = (q?: string, page = 1, pageSize = 25) =>
  adminFetch<AdminPagedResponse<AdminCustomerListItem>>(
    `/api/admin/customers?${adminAudienceQuery(q, page, pageSize)}`,
  );

export const adminListNotifyMe = (q?: string, page = 1, pageSize = 25) =>
  adminFetch<AdminPagedResponse<AdminNotifyMeListItem>>(
    `/api/admin/notify-me?${adminAudienceQuery(q, page, pageSize)}`,
  );

export const adminListSubscribers = (q?: string, page = 1, pageSize = 25) =>
  adminFetch<AdminPagedResponse<AdminSubscriberListItem>>(
    `/api/admin/subscribers?${adminAudienceQuery(q, page, pageSize)}`,
  );

// Write request shapes (match Phase 1 AdminDtos)
export type AdminProductWriteBody = {
  slug?: string; title: string; excerpt: string; description: string[];
  priceCents: number; compareAtPriceCents: number | null; available: boolean;
  productType: string; images: string[];
  options?: { name: string; values: string[] }[]; // optional now — BE preserves/defaults
  sourceLinks: { label: string; href: string; image?: string; alt?: string }[] | null;
  reviewImages: string[] | null; inspirationImages: string[] | null;
  tags: string[]; collectionSlugs: string[];
  publishedAt?: string | null;
};

export type AdminCollectionWriteBody = {
  slug?: string; title: string; excerpt: string; heroImage: string | null;
  defaultSort: string; homepageSlot: string | null;
  productOrder: string[]; sortIndex: number;
};

// ----------------- Phase 4a: chrome admin -----------------

// Storefront navigation
export type AdminNavigationItem = {
  id: string;
  parentId: string | null;
  label: string;
  href: string;
  sortIndex: number;
  enabled: boolean;
};

export type AdminNavigationResponse = {
  items: AdminNavigationItem[];
  revision: string;
};

export const adminListNavigation = () =>
  adminFetch<AdminNavigationResponse>("/api/admin/navigation");

export const adminReplaceNavigation = (items: AdminNavigationItem[], expectedRevision: string) =>
  adminFetch<AdminNavigationResponse>("/api/admin/navigation", {
    method: "PUT",
    body: JSON.stringify({ items, expectedRevision }),
  });

// Static pages
export type AdminStaticPageWriteBody = {
  slug?: string; // required on create
  title: string;
  intro: string;
  blocks: string[];
};
export const adminListStaticPages = () => adminFetch<StaticPage[]>("/api/admin/static-pages");
export const adminGetStaticPage = (slug: string) => adminFetch<StaticPage>(`/api/admin/static-pages/${slug}`);
export const adminCreateStaticPage = (body: AdminStaticPageWriteBody) =>
  adminFetch<StaticPage>("/api/admin/static-pages", { method: "POST", body: JSON.stringify(body) });
export const adminUpdateStaticPage = (slug: string, body: AdminStaticPageWriteBody) =>
  adminFetch<StaticPage>(`/api/admin/static-pages/${slug}`, { method: "PUT", body: JSON.stringify(body) });
export const adminDeleteStaticPage = (slug: string) =>
  adminFetch<void>(`/api/admin/static-pages/${slug}`, { method: "DELETE" });

// Footer links
export type AdminFooterLinkWriteBody = {
  groupKey: string; groupTitle: string; label: string; href: string; sortIndex: number;
};
export type AdminFooterLink = AdminFooterLinkWriteBody & { id: string };
export const adminListFooterLinks = () => adminFetch<AdminFooterLink[]>("/api/admin/footer-links");
export const adminCreateFooterLink = (body: AdminFooterLinkWriteBody) =>
  adminFetch<AdminFooterLink>("/api/admin/footer-links", { method: "POST", body: JSON.stringify(body) });
export const adminUpdateFooterLink = (id: string, body: AdminFooterLinkWriteBody) =>
  adminFetch<AdminFooterLink>(`/api/admin/footer-links/${id}`, { method: "PUT", body: JSON.stringify(body) });
export const adminDeleteFooterLink = (id: string) =>
  adminFetch<void>(`/api/admin/footer-links/${id}`, { method: "DELETE" });

// Social links
export type AdminSocialLink = { label: string; href: string; sortIndex: number };
export type AdminSocialLinkUpdateBody = { href: string; sortIndex: number };
export const adminListSocialLinks = () => adminFetch<AdminSocialLink[]>("/api/admin/social-links");
export const adminCreateSocialLink = (body: AdminSocialLink) =>
  adminFetch<AdminSocialLink>("/api/admin/social-links", { method: "POST", body: JSON.stringify(body) });
export const adminUpdateSocialLink = (label: string, body: AdminSocialLinkUpdateBody) =>
  adminFetch<AdminSocialLink>(`/api/admin/social-links/${encodeURIComponent(label)}`, { method: "PUT", body: JSON.stringify(body) });
export const adminDeleteSocialLink = (label: string) =>
  adminFetch<void>(`/api/admin/social-links/${encodeURIComponent(label)}`, { method: "DELETE" });

// About
export type AdminAboutSection = { id: string; title: string; body: string[]; image: string; alt: string; background: string; sortIndex: number };
export type AdminAboutSectionWriteBody = { title: string; body: string[]; image: string; alt: string; background: string; sortIndex: number };

export const adminListAboutSections = () => adminFetch<AdminAboutSection[]>("/api/admin/about");
export const adminCreateAboutSection = (body: AdminAboutSectionWriteBody) =>
  adminFetch<AdminAboutSection>("/api/admin/about", { method: "POST", body: JSON.stringify(body) });
export const adminUpdateAboutSection = (id: string, body: AdminAboutSectionWriteBody) =>
  adminFetch<AdminAboutSection>(`/api/admin/about/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(body) });
export const adminDeleteAboutSection = (id: string) =>
  adminFetch<void>(`/api/admin/about/${encodeURIComponent(id)}`, { method: "DELETE" });
export const adminUploadAboutImage = (id: string, file: File) => {
  const fd = new FormData(); fd.append("file", file);
  return adminFetch<{ url: string }>(`/api/admin/about/${encodeURIComponent(id)}/image`, { method: "POST", body: fd });
};

// Comics
export type AdminComicImage = { src: string; alt: string };
export type AdminComic = { id: string; title: string; description: string; hasDownload: boolean; images: AdminComicImage[]; sortIndex: number };
export type AdminComicWorld = { id: string; title: string; comics: AdminComic[]; sortIndex: number };
export type AdminComicWriteBody = { title: string; description: string; hasDownload: boolean; images: AdminComicImage[]; sortIndex: number };
export type AdminComicWorldWriteBody = { title: string; sortIndex: number };

export const adminListComicWorlds = () => adminFetch<AdminComicWorld[]>("/api/admin/comics");
export const adminCreateComicWorld = (body: AdminComicWorldWriteBody) =>
  adminFetch<AdminComicWorld>("/api/admin/comics", { method: "POST", body: JSON.stringify(body) });
export const adminUpdateComicWorld = (id: string, body: AdminComicWorldWriteBody) =>
  adminFetch<AdminComicWorld>(`/api/admin/comics/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(body) });
export const adminDeleteComicWorld = (id: string) =>
  adminFetch<void>(`/api/admin/comics/${encodeURIComponent(id)}`, { method: "DELETE" });

export const adminListComics = (worldId: string) =>
  adminFetch<AdminComic[]>(`/api/admin/comics/${encodeURIComponent(worldId)}/comics`);
export const adminCreateComic = (worldId: string, body: AdminComicWriteBody) =>
  adminFetch<AdminComic>(`/api/admin/comics/${encodeURIComponent(worldId)}/comics`, { method: "POST", body: JSON.stringify(body) });
export const adminUpdateComic = (worldId: string, comicId: string, body: AdminComicWriteBody) =>
  adminFetch<AdminComic>(`/api/admin/comics/${encodeURIComponent(worldId)}/comics/${encodeURIComponent(comicId)}`, { method: "PUT", body: JSON.stringify(body) });
export const adminDeleteComic = (worldId: string, comicId: string) =>
  adminFetch<void>(`/api/admin/comics/${encodeURIComponent(worldId)}/comics/${encodeURIComponent(comicId)}`, { method: "DELETE" });
export const adminUploadComicImage = (worldId: string, comicId: string, file: File) => {
  const fd = new FormData(); fd.append("file", file);
  return adminFetch<{ url: string }>(`/api/admin/comics/${encodeURIComponent(worldId)}/comics/${encodeURIComponent(comicId)}/image`, { method: "POST", body: fd });
};

// Blogs
export type AdminBlogCategory = { slug: string; title: string; excerpt: string; image: string; sortIndex: number };
export type AdminBlogCategoryWriteBody = { title: string; excerpt: string; image: string; sortIndex: number };
export type AdminBlogCategoryCreateBody = AdminBlogCategoryWriteBody & { slug: string };
export type AdminArticle = { slug: string; blogSlug: string; title: string; excerpt: string; image: string; body: string[]; sortIndex?: number };
export type AdminArticleWriteBody = { title: string; excerpt: string; image: string; body: string[]; sortIndex: number };
export type AdminArticleCreateBody = AdminArticleWriteBody & { slug: string };

export const adminListBlogCategories = () => adminFetch<AdminBlogCategory[]>("/api/admin/blogs");
export const adminCreateBlogCategory = (body: AdminBlogCategoryCreateBody) =>
  adminFetch<AdminBlogCategory>("/api/admin/blogs", { method: "POST", body: JSON.stringify(body) });
export const adminUpdateBlogCategory = (slug: string, body: AdminBlogCategoryWriteBody) =>
  adminFetch<AdminBlogCategory>(`/api/admin/blogs/${encodeURIComponent(slug)}`, { method: "PUT", body: JSON.stringify(body) });
export const adminDeleteBlogCategory = (slug: string) =>
  adminFetch<void>(`/api/admin/blogs/${encodeURIComponent(slug)}`, { method: "DELETE" });
export const adminUploadBlogCategoryImage = (slug: string, file: File) => {
  const fd = new FormData(); fd.append("file", file);
  return adminFetch<{ url: string }>(`/api/admin/blogs/${encodeURIComponent(slug)}/image`, { method: "POST", body: fd });
};

export const adminListArticles = (categorySlug: string) =>
  adminFetch<AdminArticle[]>(`/api/admin/blogs/${encodeURIComponent(categorySlug)}/articles`);
export const adminCreateArticle = (categorySlug: string, body: AdminArticleCreateBody) =>
  adminFetch<AdminArticle>(`/api/admin/blogs/${encodeURIComponent(categorySlug)}/articles`, { method: "POST", body: JSON.stringify(body) });
export const adminUpdateArticle = (categorySlug: string, articleSlug: string, body: AdminArticleWriteBody) =>
  adminFetch<AdminArticle>(`/api/admin/blogs/${encodeURIComponent(categorySlug)}/articles/${encodeURIComponent(articleSlug)}`, { method: "PUT", body: JSON.stringify(body) });
export const adminDeleteArticle = (categorySlug: string, articleSlug: string) =>
  adminFetch<void>(`/api/admin/blogs/${encodeURIComponent(categorySlug)}/articles/${encodeURIComponent(articleSlug)}`, { method: "DELETE" });
export const adminUploadArticleImage = (categorySlug: string, articleSlug: string, file: File) => {
  const fd = new FormData(); fd.append("file", file);
  return adminFetch<{ url: string }>(`/api/admin/blogs/${encodeURIComponent(categorySlug)}/articles/${encodeURIComponent(articleSlug)}/image`, { method: "POST", body: fd });
};

// Gallery
export type AdminGalleryImage = { id: string; src: string; alt: string; sortIndex: number };
export type AdminGalleryWriteBody = { src: string; alt: string; sortIndex: number };
export const adminListGallery = () => adminFetch<AdminGalleryImage[]>("/api/admin/gallery");
export const adminCreateGalleryImage = (body: AdminGalleryWriteBody) =>
  adminFetch<AdminGalleryImage>("/api/admin/gallery", { method: "POST", body: JSON.stringify(body) });
export const adminUpdateGalleryImage = (id: string, body: AdminGalleryWriteBody) =>
  adminFetch<AdminGalleryImage>(`/api/admin/gallery/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(body) });
export const adminDeleteGalleryImage = (id: string) =>
  adminFetch<void>(`/api/admin/gallery/${encodeURIComponent(id)}`, { method: "DELETE" });
export const adminUploadGalleryImage = (file: File) => {
  const fd = new FormData(); fd.append("file", file);
  return adminFetch<{ url: string }>("/api/admin/gallery/upload", { method: "POST", body: fd });
};

// FAQs
export type AdminFaq = { slug: string; question: string; answer: string; group: string | null; sortIndex: number };
export type AdminFaqUpdateBody = { question: string; answer: string; group: string | null; sortIndex: number };
export type AdminFaqCreateBody = { slug: string; question: string; answer: string; group: string | null; sortIndex: number };
export const adminListFaqs = () => adminFetch<AdminFaq[]>("/api/admin/faqs");
export const adminCreateFaq = (body: AdminFaqCreateBody) =>
  adminFetch<AdminFaq>("/api/admin/faqs", { method: "POST", body: JSON.stringify(body) });
export const adminUpdateFaq = (slug: string, body: AdminFaqUpdateBody) =>
  adminFetch<AdminFaq>(`/api/admin/faqs/${encodeURIComponent(slug)}`, { method: "PUT", body: JSON.stringify(body) });
export const adminDeleteFaq = (slug: string) =>
  adminFetch<void>(`/api/admin/faqs/${encodeURIComponent(slug)}`, { method: "DELETE" });

// Featured On
export type AdminFeaturedOn = { slug: string; label: string; href: string; image: string; alt: string; sortIndex: number };
export type AdminFeaturedOnUpdateBody = { label: string; href: string; image: string; alt: string; sortIndex: number };
export const adminListFeaturedOn = () => adminFetch<AdminFeaturedOn[]>("/api/admin/featured-on");
export const adminCreateFeaturedOn = (body: AdminFeaturedOn) =>
  adminFetch<AdminFeaturedOn>("/api/admin/featured-on", { method: "POST", body: JSON.stringify(body) });
export const adminUpdateFeaturedOn = (slug: string, body: AdminFeaturedOnUpdateBody) =>
  adminFetch<AdminFeaturedOn>(`/api/admin/featured-on/${encodeURIComponent(slug)}`, { method: "PUT", body: JSON.stringify(body) });
export const adminDeleteFeaturedOn = (slug: string) =>
  adminFetch<void>(`/api/admin/featured-on/${encodeURIComponent(slug)}`, { method: "DELETE" });
export const adminUploadFeaturedOnImage = (slug: string, file: File) => {
  const fd = new FormData(); fd.append("file", file);
  return adminFetch<{ url: string }>(`/api/admin/featured-on/${encodeURIComponent(slug)}/image`, { method: "POST", body: fd });
};

// Trending terms
export type AdminTrendingTerm = { term: string; sortIndex: number };
export const adminListTrendingTerms = () => adminFetch<AdminTrendingTerm[]>("/api/admin/trending-terms");
export const adminCreateTrendingTerm = (body: AdminTrendingTerm) =>
  adminFetch<AdminTrendingTerm>("/api/admin/trending-terms", { method: "POST", body: JSON.stringify(body) });
export const adminUpdateTrendingTerm = (term: string, body: { sortIndex: number }) =>
  adminFetch<AdminTrendingTerm>(`/api/admin/trending-terms/${encodeURIComponent(term)}`, { method: "PUT", body: JSON.stringify(body) });
export const adminDeleteTrendingTerm = (term: string) =>
  adminFetch<void>(`/api/admin/trending-terms/${encodeURIComponent(term)}`, { method: "DELETE" });
