/**
 * Workspace Studio - industry packs.
 *
 * A preset is a declarative bundle of terminology, ticket types, custom
 * fields, tags and custom modules for a vertical. Applying a preset is
 * additive and idempotent: existing rows are never overwritten or removed, so
 * a workspace can switch packs or keep extra configuration.
 *
 * Pure catalogue module (no database access) so it can be unit-tested and
 * rendered directly by the Workspace Studio UI.
 */
import type { CustomFieldType, ModuleFieldDef } from "@/lib/db/schema";
import type { Terminology } from "@/lib/terminology";

export type PresetTicketType = {
  name: string;
  slug: string;
  description: string;
  color: string;
};

export type PresetCustomField = {
  name: string;
  fieldType: CustomFieldType;
  options?: string[];
  helpText?: string;
  isRequired?: boolean;
};

export type PresetTag = { name: string; color: string };

export type PresetModule = {
  name: string;
  slug: string;
  description: string;
  icon: string;
  fields: ModuleFieldDef[];
};

export type IndustryPreset = {
  key: string;
  name: string;
  tagline: string;
  description: string;
  icon: string;
  color: string;
  terminology: Partial<Terminology>;
  ticketTypes: PresetTicketType[];
  customFields: PresetCustomField[];
  tags: PresetTag[];
  modules: PresetModule[];
};

/** URL/key friendly slug used for presets, modules and generated taxonomy slugs. */
export function slugifyKey(value: string, max = 80): string {
  const slug = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/g, "");
  return slug || "item";
}

export const INDUSTRY_PRESETS: IndustryPreset[] = [
  {
    key: "general",
    name: "General support",
    tagline: "IT, software and internal helpdesk teams",
    description:
      "The classic support desk setup: incidents, questions, problems and feature requests with environment tracking and a lightweight asset register.",
    icon: "headset",
    color: "#4C1D95",
    terminology: {
      ticketSingular: "Ticket",
      ticketPlural: "Tickets",
      customerSingular: "Customer",
      customerPlural: "Customers",
      agentSingular: "Agent",
      agentPlural: "Agents",
      departmentSingular: "Department",
      departmentPlural: "Departments",
      kbLabel: "Knowledge Base",
      chatLabel: "Live Chat",
    },
    ticketTypes: [
      {
        name: "Question",
        slug: "question",
        description: "General questions and how-to help",
        color: "#4C1D95",
      },
      {
        name: "Incident",
        slug: "incident",
        description: "Something is broken or degraded",
        color: "#A32A2A",
      },
      {
        name: "Problem",
        slug: "problem",
        description: "Ongoing issues needing root-cause work",
        color: "#8A5A0A",
      },
      {
        name: "Feature",
        slug: "feature",
        description: "Feature requests and enhancements",
        color: "#7C5BB8",
      },
    ],
    customFields: [
      {
        name: "Environment",
        fieldType: "select",
        options: ["Production", "Staging", "Development"],
        helpText: "Where the issue was observed.",
      },
      {
        name: "Affected system",
        fieldType: "text",
        helpText: "Product, service or application name.",
      },
      {
        name: "Impact",
        fieldType: "select",
        options: ["Single user", "Team", "Company-wide"],
        helpText: "How many users are affected.",
      },
    ],
    tags: [
      { name: "vip", color: "#4C1D95" },
      { name: "bug", color: "#A32A2A" },
      { name: "how-to", color: "#4C1D95" },
    ],
    modules: [
      {
        name: "Assets",
        slug: "assets",
        description:
          "Hardware, software licences and equipment assigned to staff.",
        icon: "package",
        fields: [
          {
            key: "asset_tag",
            label: "Asset tag",
            type: "text",
            required: true,
          },
          {
            key: "category",
            label: "Category",
            type: "select",
            options: ["Laptop", "Desktop", "Phone", "Licence", "Other"],
          },
          { key: "serial_number", label: "Serial number", type: "text" },
          { key: "assigned_on", label: "Assigned on", type: "date" },
          {
            key: "warranty_active",
            label: "Warranty active",
            type: "checkbox",
          },
        ],
      },
    ],
  },
  {
    key: "healthcare",
    name: "Healthcare & clinics",
    tagline: "Hospitals, clinics, diagnostics and care providers",
    description:
      "Patient-friendly terminology with appointment, refill, billing and clinical enquiry ticket types, plus patient and appointment registers.",
    icon: "heart-pulse",
    color: "#4C1D95",
    terminology: {
      ticketSingular: "Request",
      ticketPlural: "Patient requests",
      customerSingular: "Patient",
      customerPlural: "Patients",
      agentSingular: "Care coordinator",
      agentPlural: "Care coordinators",
      departmentSingular: "Unit",
      departmentPlural: "Units",
      kbLabel: "Patient Education",
      chatLabel: "Ask a Nurse",
    },
    ticketTypes: [
      {
        name: "Appointment request",
        slug: "appointment-request",
        description: "Book, reschedule or cancel a visit",
        color: "#4C1D95",
      },
      {
        name: "Prescription refill",
        slug: "prescription-refill",
        description: "Request a repeat prescription",
        color: "#4C1D95",
      },
      {
        name: "Billing query",
        slug: "billing-query",
        description: "Questions about invoices, HMO cover or payments",
        color: "#8A5A0A",
      },
      {
        name: "Clinical concern",
        slug: "clinical-concern",
        description: "Symptoms, follow-up or test results",
        color: "#A32A2A",
      },
    ],
    customFields: [
      {
        name: "Patient ID",
        fieldType: "text",
        helpText: "Hospital or clinic record number.",
        isRequired: true,
      },
      {
        name: "Date of birth",
        fieldType: "date",
        helpText: "Patient date of birth.",
      },
      {
        name: "Clinic location",
        fieldType: "select",
        options: ["Main hospital", "Satellite clinic", "Telehealth"],
        helpText: "Where care is being requested.",
      },
      {
        name: "Urgency",
        fieldType: "select",
        options: ["Routine", "Soon", "Urgent"],
        helpText: "Clinical triage priority.",
        isRequired: true,
      },
    ],
    tags: [
      { name: "appointment", color: "#4C1D95" },
      { name: "hmo", color: "#4C1D95" },
      { name: "follow-up", color: "#8A5A0A" },
      { name: "urgent-care", color: "#A32A2A" },
    ],
    modules: [
      {
        name: "Patients",
        slug: "patients",
        description:
          "Patient register with contact, insurance and next-of-kin details.",
        icon: "heart-pulse",
        fields: [
          {
            key: "patient_id",
            label: "Patient ID",
            type: "text",
            required: true,
          },
          { key: "date_of_birth", label: "Date of birth", type: "date" },
          { key: "phone", label: "Phone", type: "text" },
          { key: "hmo", label: "HMO / insurer", type: "text" },
          {
            key: "blood_group",
            label: "Blood group",
            type: "select",
            options: [
              "A+",
              "A-",
              "B+",
              "B-",
              "AB+",
              "AB-",
              "O+",
              "O-",
              "Unknown",
            ],
          },
        ],
      },
      {
        name: "Appointments",
        slug: "appointments",
        description: "Scheduled visits and their attendance status.",
        icon: "calendar",
        fields: [
          {
            key: "appointment_date",
            label: "Appointment date",
            type: "date",
            required: true,
          },
          { key: "clinic", label: "Clinic / unit", type: "text" },
          { key: "clinician", label: "Clinician", type: "text" },
          {
            key: "status",
            label: "Status",
            type: "select",
            options: [
              "Scheduled",
              "Checked in",
              "Completed",
              "No-show",
              "Cancelled",
            ],
          },
        ],
      },
    ],
  },
  {
    key: "real_estate",
    name: "Real estate & property",
    tagline: "Property managers, landlords and facility teams",
    description:
      "Manage maintenance requests, lease enquiries and inspections with property, tenant and inspection registers.",
    icon: "building",
    color: "#8A5A0A",
    terminology: {
      ticketSingular: "Work order",
      ticketPlural: "Work orders",
      customerSingular: "Resident",
      customerPlural: "Residents",
      agentSingular: "Property officer",
      agentPlural: "Property officers",
      departmentSingular: "Property",
      departmentPlural: "Properties",
      kbLabel: "Resident Handbook",
      chatLabel: "Resident Chat",
    },
    ticketTypes: [
      {
        name: "Maintenance request",
        slug: "maintenance-request",
        description: "Repairs, faults and service requests",
        color: "#8A5A0A",
      },
      {
        name: "Lease enquiry",
        slug: "lease-enquiry",
        description: "Rent, renewal and tenancy questions",
        color: "#4C1D95",
      },
      {
        name: "Complaint",
        slug: "property-complaint",
        description: "Noise, safety or neighbour complaints",
        color: "#A32A2A",
      },
      {
        name: "Inspection",
        slug: "inspection-request",
        description: "Book or follow up on a property inspection",
        color: "#4C1D95",
      },
    ],
    customFields: [
      {
        name: "Property address",
        fieldType: "text",
        helpText: "Street address of the property.",
        isRequired: true,
      },
      {
        name: "Unit number",
        fieldType: "text",
        helpText: "Apartment, flat or unit identifier.",
      },
      {
        name: "Maintenance category",
        fieldType: "select",
        options: [
          "Plumbing",
          "Electrical",
          "HVAC",
          "Structural",
          "Appliance",
          "Other",
        ],
        helpText: "Type of repair needed.",
      },
      {
        name: "Access instructions",
        fieldType: "textarea",
        helpText: "Gate code, availability or safety notes.",
      },
    ],
    tags: [
      { name: "urgent-repair", color: "#A32A2A" },
      { name: "lease", color: "#4C1D95" },
      { name: "inspection", color: "#4C1D95" },
      { name: "recurring", color: "#8A5A0A" },
    ],
    modules: [
      {
        name: "Properties",
        slug: "properties",
        description: "Portfolio of buildings, units and their occupancy.",
        icon: "building",
        fields: [
          { key: "address", label: "Address", type: "text", required: true },
          {
            key: "property_type",
            label: "Property type",
            type: "select",
            options: ["Apartment", "Duplex", "Office", "Retail", "Warehouse"],
          },
          { key: "units", label: "Number of units", type: "number" },
          { key: "manager", label: "Property manager", type: "text" },
          { key: "occupied", label: "Occupied", type: "checkbox" },
        ],
      },
      {
        name: "Leases",
        slug: "leases",
        description: "Tenancy agreements and renewal dates.",
        icon: "file-text",
        fields: [
          { key: "unit", label: "Unit", type: "text", required: true },
          {
            key: "tenant_name",
            label: "Tenant name",
            type: "text",
            required: true,
          },
          { key: "start_date", label: "Lease start", type: "date" },
          { key: "end_date", label: "Lease end", type: "date" },
          { key: "rent", label: "Monthly rent", type: "number" },
          {
            key: "status",
            label: "Status",
            type: "select",
            options: ["Active", "Pending renewal", "Expired", "Terminated"],
          },
        ],
      },
    ],
  },
  {
    key: "ecommerce",
    name: "E-commerce & retail",
    tagline: "Online stores, marketplaces and retail support",
    description:
      "Order, delivery and returns workflows with order references, refund amounts, plus order and product registers.",
    icon: "shopping-bag",
    color: "#4C1D95",
    terminology: {
      ticketSingular: "Case",
      ticketPlural: "Cases",
      customerSingular: "Shopper",
      customerPlural: "Shoppers",
      agentSingular: "Support specialist",
      agentPlural: "Support specialists",
      departmentSingular: "Desk",
      departmentPlural: "Desks",
      kbLabel: "Help Centre",
      chatLabel: "Shopping Assistant",
    },
    ticketTypes: [
      {
        name: "Order issue",
        slug: "order-issue",
        description: "Wrong, missing or damaged item",
        color: "#4C1D95",
      },
      {
        name: "Refund request",
        slug: "refund-request",
        description: "Return or refund for an order",
        color: "#4C1D95",
      },
      {
        name: "Delivery delay",
        slug: "delivery-delay",
        description: "Late or stuck shipment",
        color: "#8A5A0A",
      },
      {
        name: "Product question",
        slug: "product-question",
        description: "Pre-sale or product usage question",
        color: "#4C1D95",
      },
    ],
    customFields: [
      {
        name: "Order number",
        fieldType: "text",
        helpText: "Store order reference.",
        isRequired: true,
      },
      { name: "SKU", fieldType: "text", helpText: "Product SKU or variant." },
      {
        name: "Refund amount",
        fieldType: "number",
        helpText: "Amount requested in store currency.",
      },
      {
        name: "Delivery status",
        fieldType: "select",
        options: ["Not shipped", "In transit", "Delivered", "Returned"],
        helpText: "Latest delivery state.",
      },
    ],
    tags: [
      { name: "refund", color: "#4C1D95" },
      { name: "damaged", color: "#A32A2A" },
      { name: "vip-shopper", color: "#4C1D95" },
      { name: "delivery", color: "#8A5A0A" },
    ],
    modules: [
      {
        name: "Orders",
        slug: "orders",
        description: "Customer orders, payment state and fulfilment status.",
        icon: "shopping-bag",
        fields: [
          {
            key: "order_number",
            label: "Order number",
            type: "text",
            required: true,
          },
          { key: "order_date", label: "Order date", type: "date" },
          { key: "total", label: "Order total", type: "number" },
          {
            key: "payment_status",
            label: "Payment status",
            type: "select",
            options: ["Paid", "Pending", "Refunded", "Failed"],
          },
          {
            key: "fulfilment_status",
            label: "Fulfilment status",
            type: "select",
            options: ["Processing", "Shipped", "Delivered", "Returned"],
          },
        ],
      },
      {
        name: "Products",
        slug: "products",
        description: "Product catalogue with pricing and stock levels.",
        icon: "package",
        fields: [
          { key: "sku", label: "SKU", type: "text", required: true },
          { key: "price", label: "Price", type: "number" },
          { key: "stock", label: "Stock on hand", type: "number" },
          { key: "category", label: "Category", type: "text" },
          { key: "active", label: "Active", type: "checkbox" },
        ],
      },
    ],
  },
  {
    key: "education",
    name: "Education",
    tagline: "Schools, universities and training providers",
    description:
      "Admissions, academic and fee enquiries with student IDs and programme details, plus student and course registers.",
    icon: "graduation-cap",
    color: "#4C1D95",
    terminology: {
      ticketSingular: "Enquiry",
      ticketPlural: "Enquiries",
      customerSingular: "Student",
      customerPlural: "Students",
      agentSingular: "Student advisor",
      agentPlural: "Student advisors",
      departmentSingular: "Faculty",
      departmentPlural: "Faculties",
      kbLabel: "Student Handbook",
      chatLabel: "Campus Chat",
    },
    ticketTypes: [
      {
        name: "Admission enquiry",
        slug: "admission-enquiry",
        description: "Applications, entry requirements and screening",
        color: "#4C1D95",
      },
      {
        name: "Academic support",
        slug: "academic-support",
        description: "Courses, results and supervisor support",
        color: "#4C1D95",
      },
      {
        name: "Fee query",
        slug: "fee-query",
        description: "Tuition, payment plans and receipts",
        color: "#8A5A0A",
      },
      {
        name: "Campus IT issue",
        slug: "campus-it-issue",
        description: "Student portal, email and Wi-Fi problems",
        color: "#A32A2A",
      },
    ],
    customFields: [
      {
        name: "Student ID",
        fieldType: "text",
        helpText: "Matriculation or applicant number.",
        isRequired: true,
      },
      {
        name: "Programme",
        fieldType: "text",
        helpText: "Course or programme of study.",
      },
      {
        name: "Level",
        fieldType: "select",
        options: ["Foundation", "Undergraduate", "Postgraduate", "Doctoral"],
        helpText: "Academic level.",
      },
      {
        name: "Session",
        fieldType: "text",
        helpText: "Academic session, e.g. 2026/2027.",
      },
    ],
    tags: [
      { name: "admissions", color: "#4C1D95" },
      { name: "exams", color: "#A32A2A" },
      { name: "scholarship", color: "#4C1D95" },
      { name: "fees", color: "#8A5A0A" },
    ],
    modules: [
      {
        name: "Students",
        slug: "students",
        description:
          "Student records with programme, level and contact details.",
        icon: "graduation-cap",
        fields: [
          {
            key: "student_id",
            label: "Student ID",
            type: "text",
            required: true,
          },
          {
            key: "programme",
            label: "Programme",
            type: "text",
            required: true,
          },
          {
            key: "level",
            label: "Level",
            type: "select",
            options: [
              "Foundation",
              "Undergraduate",
              "Postgraduate",
              "Doctoral",
            ],
          },
          { key: "enrolled_on", label: "Enrolled on", type: "date" },
          { key: "email", label: "Email", type: "text" },
        ],
      },
      {
        name: "Courses",
        slug: "courses",
        description: "Course catalogue and enrolment capacity.",
        icon: "book-open",
        fields: [
          {
            key: "course_code",
            label: "Course code",
            type: "text",
            required: true,
          },
          { key: "title", label: "Course title", type: "text", required: true },
          { key: "credits", label: "Credits", type: "number" },
          {
            key: "semester",
            label: "Semester",
            type: "select",
            options: ["First", "Second", "Summer"],
          },
          { key: "active", label: "Active", type: "checkbox" },
        ],
      },
    ],
  },
  {
    key: "government",
    name: "Government & public sector",
    tagline: "Agencies, local government and public services",
    description:
      "Citizen service requests, permits and complaints with ward and agency details, plus citizen and permit registers.",
    icon: "landmark",
    color: "#1D6B43",
    terminology: {
      ticketSingular: "Service request",
      ticketPlural: "Service requests",
      customerSingular: "Citizen",
      customerPlural: "Citizens",
      agentSingular: "Officer",
      agentPlural: "Officers",
      departmentSingular: "Agency",
      departmentPlural: "Agencies",
      kbLabel: "Public Notices",
      chatLabel: "Citizen Chat",
    },
    ticketTypes: [
      {
        name: "Service request",
        slug: "service-request",
        description: "Request for a public service or amenity",
        color: "#1D6B43",
      },
      {
        name: "Complaint",
        slug: "citizen-complaint",
        description: "Complaint about a public service or officer",
        color: "#A32A2A",
      },
      {
        name: "Permit enquiry",
        slug: "permit-enquiry",
        description: "Licences, permits and approvals",
        color: "#4C1D95",
      },
      {
        name: "FOI request",
        slug: "foi-request",
        description: "Freedom of information or records request",
        color: "#8A5A0A",
      },
    ],
    customFields: [
      {
        name: "Citizen ID",
        fieldType: "text",
        helpText: "National ID or citizen reference.",
        isRequired: true,
      },
      {
        name: "Ward",
        fieldType: "text",
        helpText: "Electoral ward or district.",
      },
      {
        name: "Agency",
        fieldType: "select",
        options: [
          "Works",
          "Water",
          "Health",
          "Education",
          "Transport",
          "Other",
        ],
        helpText: "Responsible agency.",
      },
      {
        name: "Request reference",
        fieldType: "text",
        helpText: "Existing government reference number.",
      },
    ],
    tags: [
      { name: "citizen", color: "#1D6B43" },
      { name: "infrastructure", color: "#8A5A0A" },
      { name: "foi", color: "#4C1D95" },
      { name: "escalated", color: "#A32A2A" },
    ],
    modules: [
      {
        name: "Citizens",
        slug: "citizens",
        description: "Citizen register with ward and contact details.",
        icon: "users",
        fields: [
          {
            key: "citizen_id",
            label: "Citizen ID",
            type: "text",
            required: true,
          },
          { key: "ward", label: "Ward", type: "text" },
          { key: "phone", label: "Phone", type: "text" },
          { key: "email", label: "Email", type: "text" },
          { key: "verified", label: "Verified", type: "checkbox" },
        ],
      },
      {
        name: "Permits",
        slug: "permits",
        description: "Permit and licence applications with validity dates.",
        icon: "file-text",
        fields: [
          {
            key: "permit_number",
            label: "Permit number",
            type: "text",
            required: true,
          },
          {
            key: "permit_type",
            label: "Permit type",
            type: "select",
            options: ["Building", "Business", "Event", "Transport", "Other"],
          },
          { key: "issued_on", label: "Issued on", type: "date" },
          { key: "expires_on", label: "Expires on", type: "date" },
          {
            key: "status",
            label: "Status",
            type: "select",
            options: [
              "Submitted",
              "Under review",
              "Approved",
              "Rejected",
              "Expired",
            ],
          },
        ],
      },
    ],
  },
  {
    key: "financial_services",
    name: "Financial services",
    tagline: "Banks, fintechs, insurers and cooperatives",
    description:
      "Dispute, account and loan workflows with account and transaction references, plus account and dispute registers.",
    icon: "landmark",
    color: "#4C1D95",
    terminology: {
      ticketSingular: "Case",
      ticketPlural: "Cases",
      customerSingular: "Customer",
      customerPlural: "Customers",
      agentSingular: "Support officer",
      agentPlural: "Support officers",
      departmentSingular: "Desk",
      departmentPlural: "Desks",
      kbLabel: "Help Centre",
      chatLabel: "Secure Chat",
    },
    ticketTypes: [
      {
        name: "Transaction dispute",
        slug: "transaction-dispute",
        description: "Unauthorised or failed transactions",
        color: "#A32A2A",
      },
      {
        name: "Account enquiry",
        slug: "account-enquiry",
        description: "Statements, limits and account details",
        color: "#4C1D95",
      },
      {
        name: "Loan application",
        slug: "loan-application",
        description: "New loan, top-up or repayment query",
        color: "#4C1D95",
      },
      {
        name: "Fraud report",
        slug: "fraud-report",
        description: "Suspected fraud or account takeover",
        color: "#A32A2A",
      },
    ],
    customFields: [
      {
        name: "Account number",
        fieldType: "text",
        helpText: "Masked account or policy number.",
        isRequired: true,
      },
      {
        name: "Transaction reference",
        fieldType: "text",
        helpText: "Reference for the transaction in question.",
      },
      {
        name: "Disputed amount",
        fieldType: "number",
        helpText: "Amount in account currency.",
      },
      {
        name: "Dispute type",
        fieldType: "select",
        options: [
          "Unauthorised",
          "Failed transfer",
          "Duplicate debit",
          "Card fraud",
          "Other",
        ],
        helpText: "Nature of the dispute.",
      },
    ],
    tags: [
      { name: "fraud", color: "#A32A2A" },
      { name: "chargeback", color: "#8A5A0A" },
      { name: "kyc", color: "#4C1D95" },
      { name: "high-value", color: "#4C1D95" },
    ],
    modules: [
      {
        name: "Accounts",
        slug: "accounts",
        description: "Customer accounts, products and KYC status.",
        icon: "wallet",
        fields: [
          {
            key: "account_number",
            label: "Account number",
            type: "text",
            required: true,
          },
          {
            key: "account_type",
            label: "Account type",
            type: "select",
            options: ["Savings", "Current", "Fixed deposit", "Loan", "Wallet"],
          },
          { key: "branch", label: "Branch", type: "text" },
          { key: "balance", label: "Balance", type: "number" },
          { key: "kyc_verified", label: "KYC verified", type: "checkbox" },
        ],
      },
      {
        name: "Disputes",
        slug: "disputes",
        description: "Transaction disputes, provisional credits and outcomes.",
        icon: "file-text",
        fields: [
          {
            key: "transaction_ref",
            label: "Transaction reference",
            type: "text",
            required: true,
          },
          { key: "amount", label: "Amount", type: "number" },
          {
            key: "dispute_type",
            label: "Dispute type",
            type: "select",
            options: [
              "Unauthorised",
              "Failed transfer",
              "Duplicate debit",
              "Card fraud",
              "Other",
            ],
          },
          { key: "filed_on", label: "Filed on", type: "date" },
          {
            key: "outcome",
            label: "Outcome",
            type: "select",
            options: [
              "Open",
              "Provisionally credited",
              "Resolved - favour customer",
              "Resolved - favour bank",
            ],
          },
        ],
      },
    ],
  },
  {
    key: "hospitality",
    name: "Hospitality & travel",
    tagline: "Hotels, restaurants, airlines and tour operators",
    description:
      "Reservations, guest requests and feedback with booking and room details, plus guest and reservation registers.",
    icon: "utensils",
    color: "#8A5A0A",
    terminology: {
      ticketSingular: "Guest request",
      ticketPlural: "Guest requests",
      customerSingular: "Guest",
      customerPlural: "Guests",
      agentSingular: "Guest relations agent",
      agentPlural: "Guest relations agents",
      departmentSingular: "Outlet",
      departmentPlural: "Outlets",
      kbLabel: "Guest Guide",
      chatLabel: "Concierge Chat",
    },
    ticketTypes: [
      {
        name: "Reservation",
        slug: "reservation-request",
        description: "New booking, changes or cancellations",
        color: "#8A5A0A",
      },
      {
        name: "In-stay request",
        slug: "in-stay-request",
        description: "Housekeeping, room service or facilities",
        color: "#4C1D95",
      },
      {
        name: "Guest feedback",
        slug: "guest-feedback",
        description: "Compliments and complaints",
        color: "#4C1D95",
      },
      {
        name: "Maintenance",
        slug: "hotel-maintenance",
        description: "Room or facility faults",
        color: "#A32A2A",
      },
    ],
    customFields: [
      {
        name: "Booking reference",
        fieldType: "text",
        helpText: "Reservation or PNR number.",
        isRequired: true,
      },
      {
        name: "Room number",
        fieldType: "text",
        helpText: "Room or table number.",
      },
      {
        name: "Guest tier",
        fieldType: "select",
        options: ["Standard", "Silver", "Gold", "Platinum"],
        helpText: "Loyalty tier.",
      },
      {
        name: "Stay dates",
        fieldType: "text",
        helpText: "Check-in and check-out dates.",
      },
    ],
    tags: [
      { name: "vip-guest", color: "#8A5A0A" },
      { name: "housekeeping", color: "#4C1D95" },
      { name: "room-service", color: "#8A5A0A" },
      { name: "complaint", color: "#A32A2A" },
    ],
    modules: [
      {
        name: "Guests",
        slug: "guests",
        description: "Guest profiles with loyalty tier and preferences.",
        icon: "users",
        fields: [
          {
            key: "guest_name",
            label: "Guest name",
            type: "text",
            required: true,
          },
          { key: "email", label: "Email", type: "text" },
          { key: "phone", label: "Phone", type: "text" },
          {
            key: "loyalty_tier",
            label: "Loyalty tier",
            type: "select",
            options: ["Standard", "Silver", "Gold", "Platinum"],
          },
          { key: "vip", label: "VIP", type: "checkbox" },
        ],
      },
      {
        name: "Reservations",
        slug: "reservations",
        description: "Bookings, rooms and arrival/departure dates.",
        icon: "calendar",
        fields: [
          {
            key: "booking_ref",
            label: "Booking reference",
            type: "text",
            required: true,
          },
          { key: "room_number", label: "Room number", type: "text" },
          { key: "check_in", label: "Check-in", type: "date" },
          { key: "check_out", label: "Check-out", type: "date" },
          {
            key: "status",
            label: "Status",
            type: "select",
            options: [
              "Confirmed",
              "Checked in",
              "Checked out",
              "Cancelled",
              "No-show",
            ],
          },
        ],
      },
    ],
  },
  {
    key: "logistics",
    name: "Logistics & delivery",
    tagline: "Couriers, freight forwarders and last-mile delivery",
    description:
      "Shipment delay, damage and address-change workflows with tracking references, plus shipment and claim registers.",
    icon: "truck",
    color: "#4C1D95",
    terminology: {
      ticketSingular: "Shipment case",
      ticketPlural: "Shipment cases",
      customerSingular: "Merchant",
      customerPlural: "Merchants",
      agentSingular: "Logistics agent",
      agentPlural: "Logistics agents",
      departmentSingular: "Hub",
      departmentPlural: "Hubs",
      kbLabel: "Shipping Guide",
      chatLabel: "Delivery Chat",
    },
    ticketTypes: [
      {
        name: "Shipment delay",
        slug: "shipment-delay",
        description: "Late or stalled delivery",
        color: "#8A5A0A",
      },
      {
        name: "Damaged parcel",
        slug: "damaged-parcel",
        description: "Item arrived damaged or tampered with",
        color: "#A32A2A",
      },
      {
        name: "Address change",
        slug: "address-change",
        description: "Redirect an in-transit shipment",
        color: "#4C1D95",
      },
      {
        name: "Lost shipment",
        slug: "lost-shipment",
        description: "Shipment cannot be located",
        color: "#4C1D95",
      },
    ],
    customFields: [
      {
        name: "Tracking number",
        fieldType: "text",
        helpText: "Waybill or tracking reference.",
        isRequired: true,
      },
      { name: "Origin", fieldType: "text", helpText: "Pickup city or hub." },
      {
        name: "Destination",
        fieldType: "text",
        helpText: "Delivery city or address.",
      },
      {
        name: "Shipment status",
        fieldType: "select",
        options: [
          "Picked up",
          "In transit",
          "Out for delivery",
          "Delivered",
          "Exception",
        ],
        helpText: "Current tracking status.",
      },
    ],
    tags: [
      { name: "delayed", color: "#8A5A0A" },
      { name: "damaged", color: "#A32A2A" },
      { name: "last-mile", color: "#4C1D95" },
      { name: "claim", color: "#4C1D95" },
    ],
    modules: [
      {
        name: "Shipments",
        slug: "shipments",
        description: "Shipment tracking, route and delivery status.",
        icon: "truck",
        fields: [
          {
            key: "tracking_number",
            label: "Tracking number",
            type: "text",
            required: true,
          },
          { key: "origin", label: "Origin", type: "text" },
          { key: "destination", label: "Destination", type: "text" },
          { key: "shipped_on", label: "Shipped on", type: "date" },
          {
            key: "status",
            label: "Status",
            type: "select",
            options: [
              "Picked up",
              "In transit",
              "Out for delivery",
              "Delivered",
              "Exception",
            ],
          },
        ],
      },
      {
        name: "Claims",
        slug: "claims",
        description: "Lost or damaged shipment claims and settlement status.",
        icon: "file-text",
        fields: [
          {
            key: "claim_number",
            label: "Claim number",
            type: "text",
            required: true,
          },
          {
            key: "claim_type",
            label: "Claim type",
            type: "select",
            options: ["Lost", "Damaged", "Short delivery", "Delayed"],
          },
          { key: "claim_amount", label: "Claim amount", type: "number" },
          { key: "filed_on", label: "Filed on", type: "date" },
          { key: "settled", label: "Settled", type: "checkbox" },
        ],
      },
    ],
  },
];

export function listIndustryPresets(): IndustryPreset[] {
  return INDUSTRY_PRESETS;
}

export function getIndustryPreset(
  key: string | null | undefined,
): IndustryPreset | null {
  if (!key) return null;
  return INDUSTRY_PRESETS.find((p) => p.key === key) ?? null;
}

/** Lightweight summary safe to send to client components. */
export function presetSummary(preset: IndustryPreset) {
  return {
    key: preset.key,
    name: preset.name,
    tagline: preset.tagline,
    description: preset.description,
    icon: preset.icon,
    color: preset.color,
    ticketTypeCount: preset.ticketTypes.length,
    customFieldCount: preset.customFields.length,
    tagCount: preset.tags.length,
    moduleCount: preset.modules.length,
    terminology: preset.terminology,
  };
}

export type PresetSummary = ReturnType<typeof presetSummary>;
