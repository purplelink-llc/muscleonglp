// Writes the start and finish drawings from figures.js into every
// <div data-fig="name">...</div><!--/fig--> block, so pages show them without
// JavaScript. Usage (repo root): node _build/figures.mjs [--check]
import fs from "node:fs";
import vm from "node:vm";

const ctx = vm.createContext({ Math });
vm.runInContext(fs.readFileSync("figures.js", "utf8"), ctx);
const FIG = vm.runInContext("LWYL_FIG", ctx);
let stale = 0;
for (const f of ["index.html", "start/index.html"]) {
  const s = fs.readFileSync(f, "utf8");
  const out = s.replace(/(<div [^>]*data-fig="(\w+)"([^>]*)>)[\s\S]*?<\/div><!--\/fig-->/g, (_, open, id) => {
    const m = FIG.MOVES[id];
    const single = open.includes("data-fig-once");
    const pose = (t, i) => `<figure>${FIG.svg(id, t, m.desc[i])}<figcaption>${i ? "Halfway" : "Start"}</figcaption></figure>`;
    return open + (single ? FIG.svg(id, 0, `${m.name}. ${m.desc[0]} ${m.desc[1]}`) : pose(0, 0) + pose(1, 1)) + "</div><!--/fig-->";
  });
  if (out !== s) { stale++; if (!process.argv.includes("--check")) fs.writeFileSync(f, out); }
}
console.log(stale + " pages " + (process.argv.includes("--check") ? "out of date" : "updated"));
if (stale && process.argv.includes("--check")) process.exit(1);
