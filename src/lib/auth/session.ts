import { getServerSession } from "next-auth";
import { authOptions } from "./options";
import { redirect } from "next/navigation";

export async function getSession() {
  return getServerSession(authOptions);
}

export async function requireUser() {
  const session = await getSession();
  if (!session?.user) redirect("/login");
  return session.user;
}

export async function requireAgent() {
  const user = await requireUser();
  if (!["owner", "admin", "agent"].includes(user.role)) redirect("/portal");
  return user;
}

export async function requireAdmin() {
  const user = await requireUser();
  if (!["owner", "admin"].includes(user.role)) redirect("/dashboard");
  return user;
}
