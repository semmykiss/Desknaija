/** 
 * DeskNaija Reports Module - Types
 * 
 * Industry-standard helpdesk report types covering:
 * - Ticket reports (Freshdesk-style)
 * - Agent performance (Zoho Desk-style)
 * - CSAT/Feedback analytics
 * - SLA compliance tracking
 * - Channel performance
 * - Chat analytics
 * - Call analytics
 * - Custom filtering capabilities
 */

/** Ticket status summary metrics */
export type TicketStatusSummary = {
  total: number;
  open: number;
  resolved: number;
  closed: number;
  pending: number;
  reopened: number;
};

/** Volume data point for trend tracking */
export type TicketVolumeDataPoint = {
  date: string;
  count: number;
  category: 'opened' | 'replied' | 'resolved' | 'closed';
};

/** Resolution time metrics in hours */
export type ResolutionTimeMetrics = {
  averageHours: number;
  medianHours: number;
  minHours: number;
  maxHours: number;
  under24h: number;
  under8h: number;
  over24h: number;
};

/** Agent performance report */
export type AgentReport = {
  agentId: string;
  agentName: string;
  ticketsAssigned: number;
  ticketsResolved: number;
  ticketsReplied: number;
  averageResolutionHours: number;
  firstResponseHours: number;
  workloadPercentage: number;
  status: 'active' | 'overloaded' | 'underutilized';
};

/** Chat interaction report */
export type ChatReport = {
  chatId: string;
  durationMinutes: number;
  transfers: number;
  satisfied: boolean;
  resolved: boolean;
};

/** Call interaction report */
export type CallReport = {
  callId: string;
  durationMinutes: number;
  missed: boolean;
  voicemail: boolean;
  answered: boolean;
};

/** CSAT summary metrics */
export type CSATSummary = {
  averageRating: number;
  totalResponses: number;
  ratingDistribution: Array<{ rating: number; count: number }>;
  trending: 'improving' | 'stable' | 'declining';
};

/** SLA performance metrics */
export type SLAPerformance = {
  complianceRate: number; // percentage
  breachedCount: number;
  firstContactResolutionRate: number; // percentage
  ticketsAtRisk: number;
};

/** Channel report */
export type ChannelReport = {
  channel: string;
  ticketCount: number;
  averageResolutionHours: number;
  firstResponseHours: number;
};

/** Report time filter */
export type ReportTimeFilter = 'today' | 'this-week' | 'this-month' | 'this-quarter' | 'this-year' | 'custom';

/** Extended report filter with module support */
export type ReportFilter = {
  timeFilter: ReportTimeFilter;
  startDate?: string;
  endDate?: string;
  agentIds?: string[];
  departmentIds?: string[];
  ticketStatus?: string[];
  channel?: string;
  includeChats?: boolean;
  includeCalls?: boolean;
  ratingThreshold?: number; // CSAT minimum rating
};

/** Aggregated ticket report summary */
export type TicketReportSummary = {
  id: string;
  title: string;
  generatedAt: string;
  timeFilter: ReportTimeFilter;
  statusSummary: TicketStatusSummary;
  volumeTrend: TicketVolumeDataPoint[];
  resolutionMetrics: ResolutionTimeMetrics;
  agentPerformance: AgentReport[];
  csatSummary: CSATSummary;
  slaPerformance: SLAPerformance;
  channelReports: ChannelReport[];
  chatReports: ChatReport[];
  callReports: CallReport[];
};

/** CSAT individual feedback */
export type CSATFeedback = {
  id: string;
  ticketId: string;
  rating: number;
  comment?: string;
  customerName?: string;
  submittedAt: string;
  status: 'pending' | 'sent' | 'completed';
};

/** Report generation status */
export type ReportStatus = 'pending' | 'generating' | 'completed' | 'failed';

/** Report export format */
export type ReportFormat = 'csv' | 'pdf' | 'excel' | 'html';

/** Report module types */
export type ReportModule = 'ticket' | 'agent' | 'chat' | 'call';

/** Filter by report module */
export type ReportModuleFilter = {
  module: ReportModule;
  subFilter?: Record<string, any>;
};