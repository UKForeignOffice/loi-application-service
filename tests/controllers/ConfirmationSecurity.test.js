const ApplicationController = require('../../api/controllers/ApplicationController')
const BusinessApplicationController = require('../../api/controllers/BusinessApplicationController')
const models = require('../../api/models/index')
const userModels = require('../../api/userServiceModels/models')
const HelperService = require('../../api/services/HelperService')

describe('Confirmation application access', () => {
  let query

  beforeEach(() => {
    query = vi.spyOn(models.sequelize, 'query').mockResolvedValue([{ doc_count: 2 }])
    vi.spyOn(models.Application, 'findOne').mockResolvedValue({
      serviceType: 1,
      unique_app_id: 'ref',
      submitted: 'queued',
    })
    vi.spyOn(models.ApplicationPaymentDetails, 'findOne').mockResolvedValue({
      payment_complete: true,
      payment_status: 'AUTHORISED',
    })
    vi.stubGlobal('EmailService', { submissionConfirmation: vi.fn() })
    vi.spyOn(models.UsersBasicDetails, 'findOne').mockResolvedValue({ email: 'test@example.com' })
    vi.spyOn(models.AdditionalApplicationInfo, 'findOne').mockResolvedValue({ user_ref: 'customer' })
    vi.spyOn(userModels.User, 'findOne').mockResolvedValue({ id: 1, email: 'test@example.com' })
    vi.spyOn(userModels.AccountDetails, 'findOne').mockResolvedValue({})
    vi.spyOn(HelperService, 'getUserData').mockReturnValue({})
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  for (const [name, controller] of [
    ['standard', ApplicationController],
    ['business', BusinessApplicationController],
  ]) {
    it.each([
      '456',
      "123' OR '1'='1",
      undefined,
      ['123'],
    ])(`${name} rejects an unrelated or invalid application ID`, (id) => {
      const req = { query: { id }, session: { appId: 123 } }
      const res = { view: vi.fn() }

      controller.confirmation(req, res)

      expect(res.view).toHaveBeenCalledWith('500', {})
      expect(models.Application.findOne).not.toHaveBeenCalled()
      expect(query).not.toHaveBeenCalled()
    })

    it(`${name} renders an authorized application with parameterized queries`, async () => {
      const req = {
        query: { id: '123', appReference: 'ref' },
        session: { appId: 123, email: 'test@example.com', email_sent_for_app: '123', appSubmittedStatus: true },
      }
      let render
      const rendered = new Promise((resolve) => {
        render = resolve
      })
      const res = { view: vi.fn((...args) => render(args)) }

      controller.confirmation(req, res)
      const [view, data] = await rendered

      expect(view).toBe(
        name === 'standard'
          ? 'applicationForms/applicationSubmissionSuccessful.ejs'
          : 'businessForms/application-successful.ejs',
      )
      expect(data.application_id).toBe('123')
      expect(query).toHaveBeenCalledTimes(name === 'standard' ? 3 : 1)
      for (const [sql, options] of query.mock.calls) {
        expect(sql).toContain('application_id=:application_id')
        expect(options.replacements).toEqual({ application_id: '123' })
      }
      const queries = query.mock.calls.map(([sql]) => sql)
      expect(queries.some((sql) => sql.includes('"UserDocumentCount"'))).toBe(true)
      if (name === 'standard') {
        expect(queries.some((sql) => sql.includes('"UserPostageDetails"'))).toBe(true)
        expect(queries.some((sql) => sql.includes('"UserDocuments"'))).toBe(true)
      }
    })

    it.each([
      null,
      { payment_complete: false, payment_status: 'AUTHORISED' },
      { payment_complete: true, payment_status: 'FAILED' },
      { payment_complete: true, payment_status: null },
    ])(`${name} rejects confirmation without persisted payment authorization: %j`, async (payment) => {
      models.ApplicationPaymentDetails.findOne.mockResolvedValue(payment)
      const req = {
        query: { id: '123', appReference: 'ref' },
        session: { appId: 123, appSubmittedStatus: true },
      }
      const res = { view: vi.fn() }

      await controller.confirmation(req, res)

      expect(res.view).toHaveBeenCalledWith('500', {})
      expect(query).not.toHaveBeenCalled()
      expect(EmailService.submissionConfirmation).not.toHaveBeenCalled()
    })

    it(`${name} rejects a paid draft without sending a success email`, async () => {
      models.Application.findOne.mockResolvedValue({ submitted: 'draft' })
      const req = { query: { id: '123' }, session: { appId: 123 } }
      const res = { view: vi.fn() }

      await controller.confirmation(req, res)

      expect(res.view).toHaveBeenCalledWith('500', {})
      expect(query).not.toHaveBeenCalled()
      expect(EmailService.submissionConfirmation).not.toHaveBeenCalled()
    })

    it(`${name} fails closed when the payment lookup fails`, async () => {
      models.ApplicationPaymentDetails.findOne.mockRejectedValue(new Error('Payment database unavailable'))
      const req = { query: { id: '123' }, session: { appId: 123 } }
      const res = { view: vi.fn(), serverError: vi.fn() }

      await controller.confirmation(req, res)

      expect(res.serverError).toHaveBeenCalledOnce()
      expect(query).not.toHaveBeenCalled()
      expect(EmailService.submissionConfirmation).not.toHaveBeenCalled()
    })
  }

  it('preserves the business session-expired redirect', () => {
    const req = { query: { id: '123' }, session: {}, cookies: { LoggedIn: 'true' } }
    const res = { clearCookie: vi.fn(), redirect: vi.fn() }

    BusinessApplicationController.confirmation(req, res)

    expect(res.clearCookie).toHaveBeenCalledWith('LoggedIn')
    expect(res.redirect).toHaveBeenCalledWith('/session-expired?LoggedIn=true')
    expect(query).not.toHaveBeenCalled()
  })
})
