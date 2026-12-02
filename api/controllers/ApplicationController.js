/**
 * ApplicationController module.
 * @module Controller ApplicationController
 */
const summaryController = require('./SummaryController')
const eAppSubmittedController = require('./EAppSubmittedController')
const helptext = require('../../config/helptext')
const HelperService = require('../services/HelperService')
const ValidationService = require('../services/ValidationService')
const SubmissionService = require('../services/SubmissionService')
const sequelize = require('../models/index').sequelize
const AdditionalApplicationInfo = require('../models/index').AdditionalApplicationInfo
const Application = require('../models/index').Application
const ApplicationPaymentDetails = require('../models/index').ApplicationPaymentDetails
const ExportedApplicationData = require('../models/index').ExportedApplicationData
const ExportedEAppData = require('../models/index').ExportedEAppData
const UsersBasicDetails = require('../models/index').UsersBasicDetails

const applicationController = {
  /**
   * @function showDeclaration
   * @description Take user to the declaration page, after the application process has been completed
   * @param req {Array} - request object
   * @param res {Array} - response object
   * @returns res.redirect
   */
  showDeclaration: (req, res) => {
    if (HelperService.getUserData(req, res).loggedIn) {
      return res.redirect('/review-summary')
    } else {
      return res.redirect('/declaration')
    }
  },

  /**
   * @function declarationPage
   * @description To show the declaration HTML/EJS template
   * @param req {Array} - request object
   * @param res {Array} - response object
   * @returns res.view
   */
  declarationPage: (req, res) => {
    if (HelperService.getUserData(req, res).loggedIn) {
      applicationController.payForApplication(req, res)
      return null
    }
    return res.view('applicationForms/declaration.ejs', {
      application_id: req.session.appId,
      error_report: false,
      submit_status: req.session.appSubmittedStatus,
      user_data: HelperService.getUserData(req, res),
    })
  },

  /**
   * @function confirmDeclaration
   * @description Confirmation agreed, take user to payment
   * @param req {Array} - request object
   * @param res {Array} - response object
   * @return null
   */
  confirmDeclaration: (req, res) => {
    let allInfoCorrect
    if (req.param('all_info_correct')) {
      allInfoCorrect = 'okay'
    } else {
      allInfoCorrect = 'not ok'
    }

    const id = req.session.appId

    /**
     * @function Update Application record -
     * @description Update Application table record with temporary value for the confirmation all is correct flag, this will get update later to a true boolean value
     * @param allInfoCorrect {Boolean} - Boolean in the db, string within the sailsapp to force successful validation
     */
    Application.update(
      {
        all_info_correct: allInfoCorrect,
      },
      {
        where: {
          application_id: id,
        },
      },
    )
      .then(() => {
        applicationController.payForApplication(req, res)

        return null
      })
      .catch((error) => {
        sails.log.error('Error updating application:', { error })

        const erroneousFields = []
        if (!req.param('all_info_correct')) {
          erroneousFields.push('all_info_correct')
        }

        const params = {
          application_id: req.session.appId,
          error_report: ValidationService.validateForm({
            error: error,
            erroneousFields: erroneousFields,
          }),
          form_values: false,
          update: false,
          submit_status: req.session.appSubmittedStatus,
          user_data: HelperService.getUserData(req, res),
        }

        return res.view('applicationForms/declaration.ejs', params)
      })
  },

  /**
   * @function payForApplication
   * @description Redirect to payment service, send the application ID
   * @param req {Array} - request object
   * @param res {Array} - response object
   * @return res.redirect
   */
  payForApplication: (req, res) => {
    const expectedAppType = [1]
    if (!HelperService.checkApplicationHasValidSession(req, expectedAppType)) {
      return res.serverError(`Reject this application as appType in session is invalid`)
    }

    const queryApplicationPrice_view = `select * from "vw_ApplicationPrice" where application_id='${req.session.appId}'`

    sequelize
      .query(queryApplicationPrice_view, {
        type: sequelize.QueryTypes.SELECT,
      })
      .then(function (resultSet) {
        if (resultSet.length !== 1) {
          // throw error if we don't have exactly one result
          const err = new Error(`vw_ApplicationPrice returned ${resultSet.length} rows instead of exactly 1`)
          this.emit('error', err)
        } else {
          // should only be one result from query, return the total_price column value
          const totalPrice = resultSet[0].total_price

          // if a user is currently logged in, get their payment reference
          let payment_ref = '0'

          const userLoggedIn = HelperService.LoggedInStatus(req)
          if (userLoggedIn) {
            payment_ref = req.session.payment_reference
          }

          // add entry to payment details table (including payment ref if present)
          ApplicationPaymentDetails.findOne({
            where: { application_id: req.session.appId },
          }).then((data) => {
            if (!data) {
              ApplicationPaymentDetails.create({
                application_id: req.session.appId,
                payment_amount: totalPrice,
                oneclick_reference: payment_ref,
              })
                .then(() => {
                  // get URL for payment service (environment specific - override in /config/env/<environment>)
                  const redirectUrl = sails.config.payment.paymentStartPageUrl

                  // redirect - posts to payment service URL (will include application_id from original request as post data)
                  res.redirect(307, redirectUrl)

                  return null
                })
                .catch((error) => {
                  sails.log.error('Error creating application payment details:', { error })
                })
            } else {
              if (data.payment_complete) {
                if (data.payment_status === 'AUTHORISED') {
                  return res.view('paymentError.ejs', {
                    application_id: req.session.appId,
                    error_report: true,
                    submit_status: req.session.appSubmittedStatus,
                    user_data: HelperService.getUserData(req, res),
                  })
                }

                // Cancelled payment so carry on. Probably got here due to browser back button pushing
              }

              // update payment details in case price has changed
              ApplicationPaymentDetails.update(
                {
                  payment_amount: totalPrice,
                },
                {
                  where: {
                    application_id: req.session.appId,
                  },
                },
              )
                .then((_created) => {
                  const redirectUrl = sails.config.payment.paymentStartPageUrl
                  // redirect - posts to payment service URL (will include application_id from original request as post data)
                  return res.redirect(307, redirectUrl)
                })
                .catch((error) => {
                  sails.log.error('Error updating application payment details:', { error })
                })
            }
          })
        }

        return null
      })
      .catch((error) => {
        sails.log.error('Error querying application price view:', { error })
      })

    return null
  },

  /**
   * @function submitApplication
   * @description Send application, via the exports table, to the IIZUKA Submission API
   * @param req {Array} - request object
   * @param res {Array} - response object
   * @return confirmation action
   */
  submitApplication: (req, res) => {
    const { id } = req.query

    // This prevents users tampering with the URL
    // to render other user's application info
    const { appId } = req.session
    if (!appId || (typeof id !== 'string' && typeof id !== 'number') || String(id) !== String(appId)) {
      sails.log.error('User not authorised to view this application')
      return res.view('500', {})
    }

    sails.log.info(`${id} - attempting to submit application`)
    return Application.findOne({
      where: {
        application_id: id,
      },
    })
      .then(async (application) => {
        if (!application || !(await SubmissionService.hasAuthorisedPayment(id))) {
          sails.log.error(`${id} - submission rejected: application missing or payment not authorised`)
          return res.view('500', {})
        }
        sails.log.info(`${id} - has returned from Gov Pay`)
        if (application.submitted === 'draft') {
          sails.log.info(`${id} - has not been submitted previously`)
          sails.log.info(`${id} - exporting app data`)
          await applicationController.exportAppData(req, application)
        } else if (!SubmissionService.hasBeenQueued(application)) {
          sails.log.error(`${id} - submission rejected: invalid submission state`)
          return res.view('500', {})
        } else {
          sails.log.info(`${id} - has been submitted previously`)
        }
        if (application.serviceType === 1) {
          sails.log.info(`${id} - displaying standard confirmation page to user`)
          return applicationController.confirmation(req, res)
        } else if (application.serviceType === 4) {
          sails.log.info(`${id} - displaying eApostille confirmation page to user`)
          return eAppSubmittedController.addDocsAndRenderPage(req, res)
        } else {
          const businessApplicationController = require('./BusinessApplicationController')
          sails.log.info(`${id} - displaying business confirmation page to user`)
          return businessApplicationController.confirmation(req, res)
        }
      })
      .catch((error) => {
        sails.log.error(`${id} - has encountered an error`, error)
        return res.serverError()
      })
  },

  /**
   * @function confirmation
   * @description Get specifics to populate the confirmation page
   * @param req {Array} - request object
   * @param res {Array} - response object
   * @return res.view
   */
  confirmation: async (req, res) => {
    const application_id = req.query.id
    if (
      !req.session.appId ||
      (typeof application_id !== 'string' && typeof application_id !== 'number') ||
      String(application_id) !== String(req.session.appId)
    ) {
      sails.log.error('User not authorised to view this application')
      return res.view('500', {})
    }
    try {
      const application = await Application.findOne({ where: { application_id } })
      if (
        !SubmissionService.hasBeenQueued(application) ||
        !(await SubmissionService.hasAuthorisedPayment(application_id))
      ) {
        sails.log.error(`${application_id} - confirmation rejected: application not queued or payment not authorised`)
        return res.view('500', {})
      }
    } catch (error) {
      sails.log.error('Error checking application confirmation eligibility:', { error })
      return res.serverError()
    }
    const application_reference = req.query.appReference
    async.series(
      {
        Application: (callback) => {
          Application.findOne({
            where: { application_id: application_id },
          })
            .then((found) => {
              let appDeets = null
              if (found) {
                appDeets = found
              }
              callback(null, appDeets)

              return null
            })
            .catch((error) => {
              sails.log.error('Error querying application details:', { error })
            })
        },

        UsersBasicDetails: (callback) => {
          UsersBasicDetails.findOne({
            where: {
              application_id: application_id,
            },
          })
            .then((found) => {
              let basicDeets = null
              if (found) {
                basicDeets = found
              }
              callback(null, basicDeets)

              return null
            })
            .catch((error) => {
              sails.log.error('Error querying user basic details:', { error })
            })
        },

        PostageDetails: (callback) => {
          sequelize
            .query(
              'SELECT * FROM "PostagesAvailable" pa join "UserPostageDetails" upd on pa.id=upd.postage_available_id where upd.application_id=:application_id',
              { replacements: { application_id }, type: sequelize.QueryTypes.SELECT },
            )
            .then((results) => {
              let postDeets = null
              if (results) {
                postDeets = results
              }
              callback(null, postDeets)

              return null
            })
            .catch((error) => {
              sails.log.error('Error querying postage details:', { error })
            })
        },

        totalPricePaid: (callback) => {
          sequelize
            .query('SELECT * FROM "UserDocumentCount" udc where udc.application_id=:application_id', {
              replacements: { application_id },
              type: sequelize.QueryTypes.SELECT,
            })
            .then((results) => {
              let totalDocPriceDeets = null
              if (results) {
                totalDocPriceDeets = results[0]
              }
              callback(null, totalDocPriceDeets)

              return null
            })
            .catch((error) => {
              sails.log.error('Error querying total price paid details:', { error })
            })
        },

        documentsSelected: (callback) => {
          sequelize
            .query(
              'SELECT * FROM "UserDocuments" ud join "AvailableDocuments" ad on ud.doc_id=ad.doc_id where ud.application_id=:application_id',
              { replacements: { application_id }, type: sequelize.QueryTypes.SELECT },
            )
            .then((results) => {
              let selectedDocDeets = null
              if (results) {
                selectedDocDeets = results
              }
              callback(null, selectedDocDeets)

              return null
            })
            .catch((error) => {
              sails.log.error('Error querying user documents:', { error })
            })
        },

        // get user_ref
        AdditionalApplicationInfo: (callback) => {
          AdditionalApplicationInfo.findOne({
            where: { application_id: application_id },
          })
            .then((found) => {
              let addInfoDeets = null
              if (found) {
                addInfoDeets = found
              }
              callback(null, addInfoDeets)
              return null
            })
            .catch((error) => {
              sails.log.error('Error querying additional application info:', { error })
            })
        },
      },
      async (_err, results) => {
        // queue message for submission
        // set a session var for submission status, i.e. submitted
        req.session.appSubmittedStatus = true // true submitted, false not submitted

        const customer_ref = results?.AdditionalApplicationInfo?.user_ref ?? null

        if (
          req.session.email_sent_for_app !== application_id &&
          req.session.appId &&
          req.session.appId !== 0 &&
          results.UsersBasicDetails.email !== null
        ) {
          await EmailService.submissionConfirmation(
            results.UsersBasicDetails.email,
            application_reference,
            HelperService.getSendInformation(results.PostageDetails),
            customer_ref,
            results.Application.serviceType,
            results.Application.application_guid,
          )

          req.session.email_sent_for_app = application_id
        }

        return res.view('applicationForms/applicationSubmissionSuccessful.ejs', {
          application_id: application_id,
          email: results.UsersBasicDetails.email,
          unique_application_id: results.Application.unique_app_id,
          postage_details: results.PostageDetails,
          total_price: results.totalPricePaid,
          docs_selected: results.documentsSelected,
          user_data: HelperService.getUserData(req, res),
          user_ref: customer_ref,
          submit_status: req.session.appSubmittedStatus,
          helptext: helptext,
        })
      },
    )
  },

  /**
   * @function printCoverSheet
   * @description Display the printable version of the summary page
   * @param req {Array} - request object
   * @param res {Array} - response object
   * @return action
   */
  printCoverSheet: (req, res) => {
    summaryController.fetchAll(req, res, true)
  },

  /**
   * @function exportAppData
   * @description Move all relevent Application data provided by the user into the Exports table. This table can then be exported as a JSON object directly to the Submission API. This will also keep a history of applications made.
   * @param req {Array} - request object
   * @return send to rabbitmq response
   */
  exportAppData: async (req, application) => {
    const appId = req.query.id

    // Validate the appId to ensure it is a valid number
    if (!appId || Number.isNaN(Number(appId))) {
      sails.log.error('Invalid appId provided')
      throw new Error('Invalid appId provided')
    }

    if (!(await SubmissionService.hasAuthorisedPayment(appId))) {
      throw new Error(`${appId} - export rejected: payment not authorised`)
    }
    const isEApp = application.serviceType === 4
    const storedProdToUse = isEApp ? 'populate_exportedeApostilleAppdata' : 'populate_exportedapplicationdata'

    // Call PostgreSQL stored procedure using a parameterized query
    sails.log.info(`${appId} - exporting app data`)
    const results = await sequelize.query(`SELECT * FROM ${storedProdToUse}(:appId) AS exported`, {
      replacements: { appId: appId },
      type: sequelize.QueryTypes.SELECT,
    })
    const exportModel = isEApp ? ExportedEAppData : ExportedApplicationData
    const alreadyExported =
      results.length === 1 &&
      results[0].exported === 0 &&
      (await exportModel.findOne({ where: { application_id: appId } }))
    if (results.length !== 1 || (results[0].exported !== 1 && !alreadyExported)) {
      throw new Error(`${appId} - application export did not create a row`)
    }
    sails.log.info('Application export to exports table completed.')
    const [queued] = await Application.update(
      {
        submitted: 'queued',
      },
      {
        where: {
          application_id: appId,
        },
      },
    )
    if (queued !== 1) {
      throw new Error(`${appId} - application was not queued`)
    }
    sails.log.info(`queued ${appId}`)
  },
}
module.exports = applicationController
