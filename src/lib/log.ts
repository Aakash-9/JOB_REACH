// Structured server logs. Callers pass ids/kinds only: never passwords, keys, resume text or message bodies.
type Fields = Record<string, string | number | boolean | null | undefined>;

const write = (level: "info" | "warn" | "error", event: string, fields: Fields = {}) => {
  if (process.env.NODE_ENV === "test") return;
  console[level](JSON.stringify({ t: new Date().toISOString(), level, event, ...fields }));
};

export const log = {
  info: (event: string, fields?: Fields) => write("info", event, fields),
  warn: (event: string, fields?: Fields) => write("warn", event, fields),
  error: (event: string, fields?: Fields) => write("error", event, fields),
};
