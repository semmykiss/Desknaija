/**
 * Shared portal form option types. Kept in the data layer so backend queries
 * and frontend form components can both depend on them without backend code
 * importing from the frontend repository.
 */
export type PortalServiceOption = {
  id: string;
  name: string;
  slug: string;
  departmentId?: string | null;
};

export type PortalTicketTypeOption = {
  slug: string;
  name: string;
  description?: string | null;
  departmentId?: string | null;
};

export type PortalCustomFieldOption = {
  slug: string;
  name: string;
  fieldType:
    | "text"
    | "textarea"
    | "number"
    | "date"
    | "select"
    | "multiselect"
    | "checkbox";
  options: Array<{ value: string; label?: string } | string>;
  isRequired: boolean;
  departmentId: string | null;
  helpText?: string | null;
};
