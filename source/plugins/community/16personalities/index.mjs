//Setup
export default async function({login, q, imports, data, account}, {enabled = false, extras = false} = {}) {
  //Plugin execution
  let browser = null
  try {
    //Check if plugin is enabled and requirements are met
    if ((!q["16personalities"]) || (!imports.metadata.plugins["16personalities"].enabled(enabled, {extras})))
      return null

    //Load inputs
    let {url, sections, scores} = imports.metadata.plugins["16personalities"].inputs({data, account, q})
    if (!url)
      throw {error: {message: "URL is not set"}}

    //Start puppeteer and navigate to page
    console.debug(`metrics/compute/${login}/plugins > 16personalities > starting browser`)
    browser = await imports.puppeteer.launch()
    console.debug(`metrics/compute/${login}/plugins > 16personalities > started ${await browser.version()}`)
    const page = await browser.newPage()
    console.debug(`metrics/compute/${login}/plugins > 16personalities > loading ${url}`)
    await page.goto(url, {waitUntil: imports.puppeteer.events})
    //Profile page is rendered client-side
    await page.waitForSelector(".sp-typeheader .code")
    await page.waitForSelector(".traitbox")

    //Fetch raw data
    const raw = await page.evaluate(() => {
      const header = document.querySelector(".sp-typeheader")
      const type = header.querySelector(".code").innerText
      return {
        color: getComputedStyle(header.querySelector(".code")).color, //eslint-disable-line no-undef
        type,
        personality: [{
          category: "Personality",
          value: header.querySelector("h1 > span:nth-child(2)").innerText,
          image: header.querySelector("img")?.src ?? null,
          //Introduction paragraph mentions the type code (the first paragraph is a quote)
          text: [...document.querySelectorAll("#intro p")].map(p => p.innerText).find(text => text.includes(type.split("-")[0])) ?? "",
        }],
        traits: [...document.querySelectorAll(".traitbox")].map(box => ({
          category: box.querySelector(".traitbox__label").innerText,
          value: box.querySelector(".traitbox__value").innerText,
          text: box.querySelector("[id^='trait-desc'] p")?.innerText ?? "",
        })),
      }
    })

    //Format data
    const {color} = raw
    const type = raw.type.trim()
    const personality = await Promise.all(raw.personality.map(async ({category, value, image, text}) => ({
      category,
      value: value.trim(),
      image: await imports.imgb64(image),
      text: text.trim(),
    })))
    const traits = raw.traits.map(({category, value, text}) => {
      //Trait value is formatted as "<score>% <value>"
      const {score, label} = value.trim().match(/^(?<score>\d+)%\s*(?<label>.+)$/)?.groups ?? {score: NaN, label: value.trim()}
      return {
        category: category.replace(":", "").trim(),
        value: `${label[0]}${label.substring(1).toLocaleLowerCase()}`,
        score: scores ? Number(score) / 100 : NaN,
        text: text.trim(),
      }
    })

    //Results
    return {sections, color, type, personality, traits}
  }
  //Handle errors
  catch (error) {
    throw imports.format.error(error)
  }
  finally {
    //Close browser, even when scraping fails
    await browser?.close()
  }
}
