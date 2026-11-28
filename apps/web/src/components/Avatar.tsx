/** A person's profile picture, or their initials on ink when they have none. */
import type { User } from "@audit-clue/contracts";

export const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();

export function Avatar({ user, size = 36 }: { user: Pick<User, "name" | "avatar_url">; size?: number }) {
  const box = { width: size, height: size };
  if (user.avatar_url)
    return <img src={user.avatar_url} alt="" style={box} className="shrink-0 rounded-full bg-bg object-cover" />;
  return (
    <span
      aria-hidden
      style={{ ...box, fontSize: Math.max(11, Math.round(size / 3)) }}
      className="grid shrink-0 place-items-center rounded-full bg-ink font-semibold text-white"
    >
      {initialsOf(user.name)}
    </span>
  );
}
