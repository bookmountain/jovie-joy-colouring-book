"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { adminCreateStaticPage, adminDeleteStaticPage, adminListStaticPages } from "@/lib/adminApi";
import type { StaticPage } from "@/lib/api";
import { StaticPageForm } from "@/components/admin/StaticPageForm";
import { AdminButton, AdminConfirmDialog, AdminPageHeader } from "@/components/admin/ui";
import { AdminTable, type AdminTableColumn } from "@/components/admin/ui/AdminTable";
import { notifyDeleted, notifyError } from "@/lib/toast";

export default function AdminStaticPagesList() {
  const router = useRouter();
  const [pages, setPages] = useState<StaticPage[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<StaticPage | null>(null);

  function reload() {
    adminListStaticPages().then(setPages);
  }
  useEffect(reload, []);

  async function handleDelete(slug: string) {
    try {
      await adminDeleteStaticPage(slug);
      notifyDeleted("Page");
      reload();
    } catch (e) {
      notifyError(e);
    } finally {
      setPendingDelete(null);
    }
  }

  return (
    <div>
      <AdminPageHeader
        title="Static pages"
        actions={
          <AdminButton onClick={() => setShowCreate(!showCreate)} type="button" variant="primary">
            {showCreate ? "Cancel" : "+ New page"}
          </AdminButton>
        }
      />
      {showCreate ? (
        <div className="mt-6">
          <StaticPageForm
            onSubmit={async (body) => {
              const created = await adminCreateStaticPage(body);
              router.push(`/admin/static-pages/${created.slug}`);
            }}
            submitLabel="Create"
          />
        </div>
      ) : null}
      <div className="mt-6">
        <AdminTable
          columns={[
            { key: "slug", label: "Slug", render: (p) => <code className="text-xs">{p.slug}</code> },
            { key: "title", label: "Title", render: (p) => <span style={{ fontWeight: 800 }}>{p.title}</span> },
            { key: "blocks", label: "Blocks", render: (p) => p.blocks.length },
            {
              key: "actions",
              label: "",
              render: (p) => (
                <div className="text-right">
                  <Link className="mr-3 text-cocoa-purple underline" href={`/admin/static-pages/${p.slug}`}>Edit</Link>
                  <button className="text-cocoa-coral underline" onClick={() => setPendingDelete(p)} type="button">Delete</button>
                </div>
              ),
            },
          ] satisfies AdminTableColumn<StaticPage>[]}
          rows={pages}
          getRowKey={(p) => p.slug}
        />
      </div>

      <AdminConfirmDialog
        open={!!pendingDelete}
        title={`Delete "${pendingDelete?.title || pendingDelete?.slug}"?`}
        body="This static page will be permanently removed."
        confirmLabel="Delete page"
        destructive
        onConfirm={() => {
          if (pendingDelete) return handleDelete(pendingDelete.slug);
        }}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
