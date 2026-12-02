BEGIN;

CREATE OR REPLACE FUNCTION public.require_authorised_payment_for_export()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM "ApplicationPaymentDetails"
        WHERE application_id = NEW.application_id
          AND payment_complete IS TRUE
          AND payment_status = 'AUTHORISED'
    ) THEN
        RAISE EXCEPTION 'Application % has no authorised payment', NEW.application_id;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER require_authorised_payment_for_export
BEFORE INSERT ON public."ExportedApplicationData"
FOR EACH ROW EXECUTE FUNCTION public.require_authorised_payment_for_export();

CREATE TRIGGER require_authorised_payment_for_export
BEFORE INSERT ON public."ExportedEAppData"
FOR EACH ROW EXECUTE FUNCTION public.require_authorised_payment_for_export();

COMMIT;
