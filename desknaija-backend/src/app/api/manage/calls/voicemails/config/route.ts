import { NextResponse } from "next/server";
import { guardPermission } from "@/lib/authz/http";
import {
  publicTranscriptionConfig,
  resolveTranscriptionConfig,
} from "@/lib/ai/transcription";

/** Safe transcription mode for the UI (never returns keys or base URLs). */
export async function GET() {
  const guard = await guardPermission("call.view");
  if (!guard.ok) return guard.response;
  return NextResponse.json({
    ...publicTranscriptionConfig(resolveTranscriptionConfig()),
  });
}
