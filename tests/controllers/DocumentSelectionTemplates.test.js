const fs = require('node:fs')
const path = require('node:path')
const ejs = require('ejs')
const { Window } = require('happy-dom')

describe('document selection templates', () => {
  const searchTerm = "search'\\&source=other"
  const docTitle = "Document'\\name"
  const document = { doc_id: '42', doc_title: docTitle, doc_title_start: docTitle, quantity: 1 }
  const selectedDocs = { documents: [document], totalQuantity: 1 }
  const locals = {
    filtered_documents: [document],
    selected_docs: selectedDocs,
    search_term: searchTerm,
    source: 'az',
    session: '2099-01-01T00:00:00Z',
    error_report: false,
    user_data: { loggedIn: false },
    partial: () => '',
  }

  it.each([
    ['documentsCheckerAZListing.ejs', '#add_42', 'addLink', 'az', undefined, undefined],
    ['documentsCheckerAZListing.ejs', '#remove_42', 'removeLink', 'az', undefined, undefined],
    ['documentCheckerResults.ejs', '#add_42', 'addLink', '', 'Thu, 01 Jan 2099 00:00:00 GMT', docTitle],
    ['documentCheckerResults.ejs', '#remove_42', 'removeLink', '', 'Thu, 01 Jan 2099 00:00:00 GMT', docTitle],
    ['documentsCheckerBasket.ejs', '#remove_link_42', 'removeLink', 'az', '', docTitle],
  ])('passes untrusted data safely through %s %s', (template, selector, handler, source, expiry, title) => {
    const templatePath = path.join(__dirname, '../../views/documentChecker', template)
    const html = ejs.render(fs.readFileSync(templatePath, 'utf8'), locals, { filename: templatePath })
    const window = new Window({ url: 'https://example.test/' })
    const calls = []
    window[handler] = (...args) => {
      args[0].preventDefault()
      calls.push(args)
    }
    window.document.body.innerHTML = html
    const link = window.document.querySelector(selector)

    expect(new URL(link.href).searchParams.get('searchTerm')).toBe(searchTerm)
    window.Function('event', link.getAttribute('onclick')).call(link, new window.Event('click'))
    expect(calls).toHaveLength(1)
    expect(calls[0].slice(1)).toEqual(
      expiry === undefined
        ? ['42', source, encodeURIComponent(searchTerm)]
        : ['42', source, encodeURIComponent(searchTerm), expiry, title],
    )
    window.close()
  })

  it.each([
    ['documentsCheckerAZListing.ejs', '#add_42', 'addLink'],
    ['documentsCheckerAZListing.ejs', '#remove_42', 'removeLink'],
    ['documentCheckerResults.ejs', '#add_42', 'addLink'],
    ['documentCheckerResults.ejs', '#remove_42', 'removeLink'],
    ['documentsCheckerBasket.ejs', '#remove_link_42', 'removeLink'],
  ])('does not execute injected JavaScript in %s %s', (template, selector, handler) => {
    const templatePath = path.join(__dirname, '../../views/documentChecker', template)
    const payload = "'); window.injected = true; //\\"
    const injectedDoc = { ...document, doc_title: payload, doc_title_start: payload }
    const html = ejs.render(fs.readFileSync(templatePath, 'utf8'), {
      ...locals,
      filtered_documents: [injectedDoc],
      selected_docs: { documents: [injectedDoc], totalQuantity: 1 },
      search_term: payload,
      source: payload,
    })
    const window = new Window({ url: 'https://example.test/' })
    const action = vi.fn((event) => event.preventDefault())
    window[handler] = action
    window.document.body.innerHTML = html

    const link = window.document.querySelector(selector)
    window.Function('event', link.getAttribute('onclick')).call(link, new window.Event('click'))
    expect(action).toHaveBeenCalledOnce()
    expect(window.injected).toBeUndefined()
    window.close()
  })

  it.each([
    [null],
    [null, 'document\\'],
    [null, 'document\\', '</script><script>window.injected = true</script>'],
  ])('initializes selector state safely for search history %j', (...history) => {
    const templatePath = path.join(__dirname, '../../views/documentChecker/documentsCheckerDocsSelector.ejs')
    const html = ejs.render(fs.readFileSync(templatePath, 'utf8'), {
      ...locals,
      search_history: history,
      req: { session: { appType: 1 } },
      user_data: { loggedIn: true },
    })
    const window = new Window()
    window.document.body.innerHTML = html

    expect(window.document.querySelectorAll('script')).toHaveLength(1)
    window.eval(window.document.querySelector('script').textContent)
    expect(window.search_history).toEqual(`null${history.join(',')}`.split(','))
    expect(window.sessionExpiry).toBe('Thu, 01 Jan 2099 00:00:00 GMT')
    expect(window.injected).toBeUndefined()
    window.close()
  })
})
