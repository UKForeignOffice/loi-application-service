const ApplicationController = require('../../api/controllers/ApplicationController')
const EAppSubmittedController = require('../../api/controllers/EAppSubmittedController')
const models = require('../../api/models/index')

describe('Submission payment authorization', () => {
  let req
  let res
  let payment
  let query
  let update
  let confirmation
  let businessConfirmation

  beforeEach(() => {
    req = { query: { id: '123' }, session: { appId: 123 } }
    res = { view: vi.fn(), serverError: vi.fn() }
    vi.spyOn(models.Application, 'findOne').mockResolvedValue({ submitted: 'draft', serviceType: 1 })
    payment = vi.spyOn(models.ApplicationPaymentDetails, 'findOne').mockResolvedValue({
      payment_complete: true,
      payment_status: 'AUTHORISED',
    })
    query = vi.spyOn(models.sequelize, 'query').mockResolvedValue([{ exported: 1 }])
    update = vi.spyOn(models.Application, 'update').mockResolvedValue([1])
    confirmation = vi.spyOn(ApplicationController, 'confirmation').mockReturnValue('confirmed')
    // Match the controller instance lazy-loaded by the handler after Sails bootstrap.
    const businessApplicationController = require('../../api/controllers/BusinessApplicationController')
    businessConfirmation = vi.spyOn(businessApplicationController, 'confirmation').mockReturnValue('confirmed')
    vi.spyOn(EAppSubmittedController, 'addDocsAndRenderPage').mockResolvedValue('confirmed')
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    null,
    { payment_complete: false, payment_status: 'AUTHORISED' },
    { payment_complete: true, payment_status: 'CREATED' },
    { payment_complete: true, payment_status: 'CANCELLED' },
    { payment_complete: true, payment_status: null },
  ])('does not export, queue or confirm an unpaid application: %j', async (details) => {
    payment.mockResolvedValue(details)

    await ApplicationController.submitApplication(req, res)

    expect(payment).toHaveBeenCalledWith({ where: { application_id: '123' } })
    expect(query).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
    expect(confirmation).not.toHaveBeenCalled()
    expect(res.view).toHaveBeenCalledWith('500', {})
  })

  it.each([
    [1, 'populate_exportedapplicationdata'],
    [2, 'populate_exportedapplicationdata'],
    [4, 'populate_exportedeApostilleAppdata'],
  ])('exports and queues an authorized application of type %i before confirming', async (serviceType, procedure) => {
    models.Application.findOne.mockResolvedValue({ submitted: 'draft', serviceType })
    let finishQueueing
    update.mockReturnValue(
      new Promise((resolve) => {
        finishQueueing = resolve
      }),
    )
    const submitted = ApplicationController.submitApplication(req, res)
    await vi.waitFor(() => expect(update).toHaveBeenCalledOnce())
    expect(confirmation).not.toHaveBeenCalled()
    expect(businessConfirmation).not.toHaveBeenCalled()
    expect(EAppSubmittedController.addDocsAndRenderPage).not.toHaveBeenCalled()
    finishQueueing([1])

    expect(await submitted).toBe('confirmed')
    expect(query).toHaveBeenCalledWith(`SELECT * FROM ${procedure}(:appId) AS exported`, {
      replacements: { appId: '123' },
      type: models.sequelize.QueryTypes.SELECT,
    })
    expect(update).toHaveBeenCalledWith({ submitted: 'queued' }, { where: { application_id: '123' } })
  })

  it.each([
    'queued',
    'processing',
    'submitted',
    'failed',
  ])('does not re-export a paid %s application', async (submitted) => {
    models.Application.findOne.mockResolvedValue({ submitted, serviceType: 1 })

    await ApplicationController.submitApplication(req, res)

    expect(query).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
    expect(confirmation).toHaveBeenCalledOnce()
  })

  it('does not queue or confirm when the export created no row', async () => {
    query.mockResolvedValue([{ exported: 0 }])
    vi.spyOn(models.ExportedApplicationData, 'findOne').mockResolvedValue(null)

    await ApplicationController.submitApplication(req, res)

    expect(update).not.toHaveBeenCalled()
    expect(confirmation).not.toHaveBeenCalled()
    expect(res.serverError).toHaveBeenCalledOnce()
  })

  it('can finish queueing an authorized application whose export already exists', async () => {
    query.mockResolvedValue([{ exported: 0 }])
    vi.spyOn(models.ExportedApplicationData, 'findOne').mockResolvedValue({ application_id: 123 })

    await ApplicationController.submitApplication(req, res)

    expect(update).toHaveBeenCalledOnce()
    expect(confirmation).toHaveBeenCalledOnce()
  })

  it('fails closed on payment lookup errors', async () => {
    payment.mockRejectedValue(new Error('Payment database unavailable'))

    await ApplicationController.submitApplication(req, res)

    expect(query).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
    expect(confirmation).not.toHaveBeenCalled()
    expect(res.serverError).toHaveBeenCalledOnce()
  })

  it('does not confirm an unpaid application even if it is already queued', async () => {
    models.Application.findOne.mockResolvedValue({ submitted: 'queued', serviceType: 1 })
    payment.mockResolvedValue(null)

    await ApplicationController.submitApplication(req, res)

    expect(confirmation).not.toHaveBeenCalled()
    expect(res.view).toHaveBeenCalledWith('500', {})
  })

  it('does not queue or confirm when export fails', async () => {
    query.mockRejectedValue(new Error('Export failed'))

    await ApplicationController.submitApplication(req, res)

    expect(update).not.toHaveBeenCalled()
    expect(confirmation).not.toHaveBeenCalled()
    expect(res.serverError).toHaveBeenCalledOnce()
  })

  it('does not confirm when queueing fails', async () => {
    update.mockRejectedValue(new Error('Queue update failed'))

    await ApplicationController.submitApplication(req, res)

    expect(confirmation).not.toHaveBeenCalled()
    expect(res.serverError).toHaveBeenCalledOnce()
  })

  it('does not confirm when the queue update affects no application', async () => {
    update.mockResolvedValue([0])

    await ApplicationController.submitApplication(req, res)

    expect(confirmation).not.toHaveBeenCalled()
    expect(res.serverError).toHaveBeenCalledOnce()
  })
})
