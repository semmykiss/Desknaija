export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({
    service: "desknaija-backend",
    status: "ok",
    health: "/api/health",
    api: "/api",
  });
}
