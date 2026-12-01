const { ApplicationPaymentDetails } = require('../models/index')

module.exports = {
  async hasAuthorisedPayment(applicationId) {
    const payment = await ApplicationPaymentDetails.findOne({
      where: { application_id: applicationId },
    })
    return payment?.payment_complete === true && payment.payment_status === 'AUTHORISED'
  },

  hasBeenQueued(application) {
    return ['queued', 'processing', 'submitted', 'failed'].includes(application?.submitted)
  },
}
