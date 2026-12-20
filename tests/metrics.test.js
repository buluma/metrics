//Imports
const processes = require("child_process")
const yaml = require("js-yaml")
const fs = require("fs")
const path = require("path")
const url = require("url")
const axios = require("axios")
const ejs = require("ejs")

//GitHub action
const action = yaml.load(fs.readFileSync(path.join(__dirname, "../action.yml"), "utf8"))
action.defaults = Object.fromEntries(Object.entries(action.inputs).map(([key, {default: value}]) => [key, value]))
action.input = vars => Object.fromEntries([...Object.entries(action.defaults), ...Object.entries(vars)].map(([key, value]) => [`INPUT_${key.toLocaleUpperCase()}`, value]))
action.run = async vars =>
  await new Promise((solve, reject) => {
    let [stdout, stderr] = ["", ""]
    const env = {...process.env, ...action.input(vars), GITHUB_REPOSITORY: "lowlighter/metrics"}
    const child = processes.spawn("node", ["source/app/action/index.mjs"], {env})
    child.stdout.on("data", data => stdout += data)
    child.stderr.on("data", data => stderr += data)
    child.on("close", code => {
      if (code === 0)
        return solve(true)
      console.log(stdout, stderr)
      reject(stdout)
    })
  })

//Web instance
const web = {}
web.run = async vars => (await axios.get(`http://localhost:3000/lowlighter?${new url.URLSearchParams(Object.fromEntries(Object.entries(vars).map(([key, value]) => [key.replace(/^plugin_/, "").replace(/_/g, "."), value])))}`)).status === 200
web.start = async () =>
  new Promise(solve => {
    let stdout = ""
    web.instance = processes.spawn("node", ["source/app/web/index.mjs"], {env: {...process.env, SANDBOX: true}})
    web.instance.stdout.on("data", data => (stdout += data, /Server ready !/.test(stdout) ? solve() : null))
    web.instance.stderr.on("data", data => console.error(`${data}`))
  })
web.stop = async () => await web.instance.kill("SIGKILL")

//Web instance placeholder
require("./../source/app/web/statics/embed/app.placeholder.js")
const placeholder = globalThis.placeholder
delete globalThis.placeholder
//faker is ESM only, so it is imported during setup rather than required here
placeholder.setup = async () =>
  placeholder.init({
    faker: (await import("@faker-js/faker")).faker,
    ejs,
    axios: {
      async get(url) {
        return axios.get(`http://localhost:3000${url}`)
      },
    },
  })
placeholder.run = async vars => {
  const options = Object.fromEntries(Object.entries(vars).map(([key, value]) => [key.replace(/^plugin_/, "").replace(/_/g, "."), value]))
  const enabled = Object.fromEntries(Object.entries(vars).filter(([key]) => /^plugin_[a-z]+$/.test(key)))
  const config = Object.fromEntries(Object.entries(options).filter(([key]) => /^config[.]/.test(key)))
  const base = Object.fromEntries(Object.entries(options).filter(([key]) => /^base[.]/.test(key)))
  return typeof await placeholder({
    templates: {selected: vars.template},
    plugins: {enabled: {...enabled, base}, options},
    config,
    version: "TEST",
    user: "lowlighter",
    avatar: "https://github.com/lowlighter.png",
  }) === "string"
}

//Setup
beforeAll(async () => {
  //Clean community template
  await fs.promises.rm(path.join(__dirname, "../source/templates/@classic"), {recursive: true, force: true})
  //Initialize web instance placeholder
  await placeholder.setup()
  //Start web instance
  await web.start()
})
//Teardown
afterAll(async () => {
  //Stop web instance
  await web.stop()
  //Clean community template
  await fs.promises.rm(path.join(__dirname, "../source/templates/@classic"), {recursive: true, force: true})
})

//Load metadata (as jest doesn't support ESM modules, we use this dirty hack)
const metadata = JSON.parse(`${
  processes.spawnSync("node", [
    "--input-type",
    "module",
    "--eval",
    'import metadata from "./source/app/metrics/metadata.mjs";console.log(JSON.stringify(await metadata({log:false})))',
  ]).stdout
}`)

//Build tests index
const tests = []
for (const type of ["plugins", "templates"]) {
  for (const name in metadata[type]) {
    const cases = yaml
      .load(fs.readFileSync(path.join(__dirname, "../tests/cases", `${name}.${type.replace(/s$/, "")}.yml`), "utf8"))
      ?.map(({name: test, with: inputs, modes = [], timeout}) => {
        const skip = new Set(Object.entries(metadata.templates).filter(([_, {readme: {compatibility}}]) => !compatibility[name]).map(([template]) => template))
        if (!(metadata[type][name].supports?.includes("repository")))
          skip.add("repository")
        return [test, inputs, {skip: [...skip], modes, timeout}]
      }) ?? []
    tests.push(...cases)
  }
}

//Tests run
describe("GitHub Action", () =>
  describe.each([
    ["classic", {}],
    ["terminal", {}],
    ["repository", {repo: "metrics"}],
  ])("Template : %s", (template, query) => {
    for (const [name, input, {skip = [], modes = [], timeout} = {}] of tests) {
      if ((skip.includes(template)) || ((modes.length) && (!modes.includes("action"))))
        test.skip(name, () => null)
      else
        test(name, async () => expect(await action.run({template, base: "", query: JSON.stringify(query), plugins_errors_fatal: true, dryrun: true, use_mocked_data: true, verify: true, retries: 1, ...input})).toBe(true), timeout)
    }
  }))

describe("Web instance", () =>
  describe.each([
    ["classic", {}],
    ["terminal", {}],
    ["repository", {repo: "metrics"}],
  ])("Template : %s", (template, query) => {
    for (const [name, input, {skip = [], modes = [], timeout} = {}] of tests) {
      if ((skip.includes(template)) || ((modes.length) && (!modes.includes("web"))))
        test.skip(name, () => null)
      else
        test(name, async () => expect(await web.run({template, base: 0, ...query, plugins_errors_fatal: true, verify: true, ...input})).toBe(true), timeout)
    }
  }))

describe("Web instance (placeholder)", () =>
  describe.each([
    ["classic", {}],
    ["terminal", {}],
  ])("Template : %s", (template, query) => {
    for (const [name, input, {skip = [], modes = [], timeout} = {}] of tests) {
      if ((skip.includes(template)) || ((modes.length) && (!modes.includes("placeholder"))))
        test.skip(name, () => null)
      else
        test(name, async () => expect(await placeholder.run({template, base: 0, ...query, ...input})).toBe(true), timeout)
    }
  }))

describe("Utilities", () =>
  test("Image to base64 falls back when remote image is not decodable", () => {
    const {stdout} = processes.spawnSync("node", [
      "--input-type",
      "module",
      "--eval",
      [
        'import http from "http";import {imgb64} from "./source/app/metrics/utils.mjs"',
        'const server = http.createServer((_, res) => res.writeHead(401, {"content-type": "text/html"}).end("<!DOCTYPE html>\\n<html><head><title>Bot check</title>")).listen(0)',
        "try { console.log(JSON.stringify({result: await imgb64(`http://localhost:${server.address().port}/avatar`)})) } finally { server.close() }",
      ].join(";"),
    ])
    const {result} = JSON.parse(`${stdout}`.trim().split("\n").pop())
    expect(result).toBe("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mOcOnfpfwAGfgLYttYINwAAAABJRU5ErkJggg==")
  }))

describe("Browser cleanup", () =>
  test.each([
    ["16personalities", "./source/plugins/community/16personalities/index.mjs", {q: {"16personalities": true}, inputs: {url: "https://example.com", sections: [], scores: false}}],
    ["achievements", "./source/plugins/achievements/index.mjs", {q: {achievements: true}, inputs: {}}],
  ])("%s closes its browser when scraping fails", (name, plugin, {q, inputs}) => {
    const {stdout} = processes.spawnSync("node", [
      "--input-type",
      "module",
      "--eval",
      [
        `import plugin from ${JSON.stringify(plugin)}`,
        "let [launched, closed] = [0, 0]",
        'const page = {goto: async () => null, waitForSelector: async () => { throw new Error("scraping failed") }, evaluate: async () => { throw new Error("scraping failed") }, close: async () => null}',
        'const browser = {version: async () => "fake", newPage: async () => page, close: async () => closed++}',
        `const imports = {metadata: {plugins: {${JSON.stringify(name)}: {enabled: () => true, inputs: () => (${JSON.stringify(inputs)})}}}, puppeteer: {launch: async () => (launched++, browser), events: []}, format: {error: error => error}, wait: async () => null}`,
        'const graphql = async () => { throw new Error("graphql unavailable") }',
        `try { await plugin({login: "user", q: ${JSON.stringify(q)}, imports, data: {}, graphql, queries: {achievements: {total: () => ""}}, account: "user"}, {enabled: true}) } catch {}`,
        "console.log(JSON.stringify({launched, closed}))",
      ].join(";"),
    ])
    expect(JSON.parse(`${stdout}`.trim().split("\n").pop())).toEqual({launched: 1, closed: 1})
  }))

describe("Languages analyzer", () =>
  test.each([
    ["without a token outside GitHub Actions", {}, "https://github.com/"],
    ["without a token when the token input is empty", {GITHUB_ACTIONS: "true", INPUT_TOKEN: ""}, "https://github.com/"],
    ["with the token input in GitHub Actions", {GITHUB_ACTIONS: "true", INPUT_TOKEN: "MOCKED_TOKEN"}, "https://MOCKED_TOKEN@github.com/"],
  ])("clones %s", (_, env, prefix) => {
    //Local repository served in place of github.com, only for the expected clone url prefix
    const root = fs.mkdtempSync(path.join(require("os").tmpdir(), "metrics-analyzer-"))
    try {
      const git = (...args) => processes.execFileSync("git", args, {cwd: root, env: {...process.env, HOME: root}, stdio: "ignore"})
      fs.writeFileSync(path.join(root, ".gitconfig"), `[url "file://${root}/remote/"]\n\tinsteadOf = ${prefix}\n[user]\n\tname = test\n\temail = test@example.com\n`)
      git("init", "-q", "work")
      fs.writeFileSync(path.join(root, "work", "file.txt"), "content")
      git("-C", "work", "add", ".")
      git("-C", "work", "commit", "-q", "-m", "initial")
      git("clone", "-q", "--bare", "work", "remote/owner/repo")
      const base = Object.fromEntries(Object.entries(process.env).filter(([key]) => !["GITHUB_ACTIONS", "INPUT_TOKEN"].includes(key)))
      const {stdout} = processes.spawnSync("node", [
        "--input-type",
        "module",
        "--eval",
        [
          'import {Analyzer} from "./source/plugins/languages/analyzer/analyzer.mjs"',
          'const analyzer = new Analyzer("user", {shell: {}, uid: "test"})',
          'const cloned = await analyzer.clone("owner/repo")',
          'await analyzer.clean(analyzer.parse("owner/repo").path)',
          "console.log(JSON.stringify({cloned}))",
        ].join(";"),
      ], {env: {...base, ...env, HOME: root, GIT_TERMINAL_PROMPT: "0"}})
      expect(JSON.parse(`${stdout}`.trim().split("\n").pop())).toEqual({cloned: true})
    }
    finally {
      fs.rmSync(root, {recursive: true, force: true})
    }
  }))
