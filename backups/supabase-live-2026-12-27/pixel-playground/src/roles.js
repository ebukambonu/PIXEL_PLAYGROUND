export const DISPLAY_ROLES = [
  "gamer",
  "supporter",
  "dev",
  "admin",
  "moderator",
  "og",
  "owner",
  "op",
  "hacker",
];
export const ROLE_LABELS = {
  gamer: "Gamer",
  supporter: "Supporter",
  dev: "Dev",
  admin: "Admin",
  moderator: "Moderator",
  og: "OG",
  owner: "Owner",
  op: "OP",
  hacker: "Hacker",
};
export function displayRole(user) {
  const role = user?.displayRole ?? user?.display_role;
  if(role === "hacker") return user?.username?.toLowerCase()==="kamneto"?"hacker":"gamer";
  return DISPLAY_ROLES.includes(role)
    ? role
    : user?.admin || user?.role === "admin"
      ? "owner"
      : "gamer";
}

export function canCustomizeBlooks(user){return Boolean(user&&(user.role==='admin'||user.admin===true||['admin','owner','dev','moderator'].includes(user.display_role??user.displayRole)));}
