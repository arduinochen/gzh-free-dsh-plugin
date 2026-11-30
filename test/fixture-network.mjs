// Deterministic integration fixtures. Live source availability remains a separate check.
// Set MEDTECH_LIVE_TESTS=1 to run the API/tool scenarios against real websites.
if (process.env.MEDTECH_LIVE_TESTS !== '1') {
  const articleUrl = 'https://example.com/medtech-fixture'
  const summary = 'A clinical artificial intelligence study evaluated 230 patients and achieved 92 percent accuracy in external validation. However, the retrospective single-center design requires further study before clinical deployment.'
  globalThis.fetch = async (input) => {
    const url = String(input)
    if (url.startsWith('https://api.crossref.org/journals/1078-8956/works?')) {
      const now = new Date()
      return Response.json({ message: { items: [{
        title: ['New clinical AI model for hospital patients'], URL: articleUrl,
        DOI: '10.0000/test-fixture', abstract: summary,
        published: { 'date-parts': [[now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate()]] },
      }] } })
    }
    if (url === articleUrl) return new Response('<article><p>' + summary + '</p></article>')
    throw new Error('Unexpected network request in integration test: ' + url)
  }
}
