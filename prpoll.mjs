import fs from "node:fs";

const file = process.argv[2] ?? "prpoll.json";
let s = fs.readFileSync(file, "utf8").toString("utf8").replace(/\u0000/g, "");
const j = JSON.parse(s.slice(s.indexOf("["), s.lastIndexOf("]") + 1));
for (const p of j) {
  const checks = (p.statusCheckRollup ?? []).map(
    (c) => `${c.name ?? c.context}:${c.conclusion ?? c.status}`,
  );
  console.log(
    `#${p.number}`.padEnd(4),
    p.headRefName.padEnd(50),
    p.isDraft ? "DRAFT" : "ready",
    "|",
    checks.join(", ") || "no-checks",
  );
}
