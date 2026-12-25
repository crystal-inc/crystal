/**
 * Crawlers, link previews and headless browsers, named by their user agent,
 * as Umami's own filter does. Directory and inspiration sites load the page
 * in a headless browser to take its screenshot; those loads are not visitors.
 */
const automatedAgent =
  /bot|crawl|spider|slurp|headless|phantomjs|puppeteer|playwright|selenium|webdriver|lighthouse|pagespeed|screenshot|preview|prerender|python|curl|wget|httpclient|okhttp|axios|node-fetch|undici|go-http|java\//i;

export function automatedClient(request: Request): boolean {
  const agent = request.headers.get('user-agent');
  return !agent || automatedAgent.test(agent);
}
