// This file is also piped to Bun inside the isolated container.
const origin = "http://127.0.0.1:8787";
const health = (await fetch(origin + "/api/health").then((response) => response.json())) as {
  ok?: boolean;
  preview?: { sha?: string };
};
if (!health.ok || health.preview?.sha !== Bun.env.AUDIT_PREVIEW_SHA) {
  throw new Error("Preview health did not report the expected revision");
}
const demo = await fetch(origin + "/preview", { redirect: "manual" });
const cookie = demo.headers.get("set-cookie")?.split(";")[0];
if (!cookie || demo.status !== 303 || demo.headers.get("location") !== "/app/cases") {
  throw new Error("The sample case did not open a viewer session");
}
const cases = await fetch(origin + "/api/wb/cases", { headers: { cookie } });
if (!cases.ok || !(await cases.text()).includes("p-00001")) throw new Error("The sample case is missing");
const page = await fetch(origin + "/app/cases");
if (!page.ok || !(await page.text()).includes('id="root"')) throw new Error("The built web app is missing");
export {};
