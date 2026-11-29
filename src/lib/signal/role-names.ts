// The ONE place role names are written. Renaming a role on every screen, in the WhatsApp bot and in the demo
// account names is a one-line change here (the internal codes rm, viewer, ... stay as they are in the API).
export type RoleCode = "rm" | "viewer" | "supervisor" | "admin" | "executive";
export const ROLE_NAMES: Record<RoleCode, string> = {
  rm: "Relationship Manager",
  viewer: "Marketing Head",
  supervisor: "Branch Manager",
  admin: "IT Administrator",
  executive: "Head Office",
};
