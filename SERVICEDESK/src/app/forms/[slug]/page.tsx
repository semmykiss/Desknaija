import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getPortalContext, resolvePortalPageTenant } from "@/lib/portal";
import { getPublicWebForm } from "@/lib/services/web-forms";
import { PublicForm, type PublicFormField } from "@/components/public-form";

export const dynamic = "force-dynamic";

type Params = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ tenant?: string }>;
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  return {
    title: `Form ${slug} - DeskNaija`,
    robots: { index: false, follow: false },
  };
}

export default async function PublicWebFormPage({
  params,
  searchParams,
}: Params) {
  const { slug } = await params;
  const { tenant: tenantRef } = await searchParams;
  const tenant = await resolvePortalPageTenant(tenantRef);
  if (!tenant) notFound();
  const form = await getPublicWebForm(tenant.id, slug);
  if (!form) notFound();
  const { branding } = getPortalContext(tenant);

  return (
    <PublicForm
      tenantSlug={tenant.slug}
      form={{
        slug: form.slug,
        name: form.name,
        description: form.description,
        fields: form.fields as PublicFormField[],
        settings: (form.settings ?? {}) as PublicFormPropsSettings,
      }}
      workspace={{
        name: branding.brandName,
        accentColor: branding.accentColor,
        logoUrl: branding.logoUrl,
        supportEmail: branding.supportEmail,
      }}
    />
  );
}

type PublicFormPropsSettings = {
  title?: string;
  description?: string;
  submitLabel?: string;
  successMessage?: string;
  redirectUrl?: string;
};
