import { cancelJob } from "@/domain/jobs/jobs";
import { vendorCancelJob } from "@/domain/vendor-portal/requests";
import { apiHandler } from "@/lib/api/handler";
import { routes } from "@/lib/api/registry";

/**
 * Body: `reason`, optional `cause` and `applyLateCancelPay` (on a detail locked by a payment hold placed before the
 * late window, pay signed-up people anyway). `cause` "vendor" records the vendor's own cancellation (coordinators and
 * admins); "vendor_hold" is read from the detail's lock, never from the body. Late cancellation pay is decided by the
 * server from who cancels and when.
 */
export const POST = apiHandler(routes["POST /jobs/{id}/cancel"], async ({ actor, params, body, run }) =>
  run((tx) =>
    body.cause === "vendor"
      ? vendorCancelJob(actor, tx, params.id, body.reason, new Date(), { applyLateCancelPay: body.applyLateCancelPay })
      : cancelJob(actor, tx, params.id, body.reason, { applyLateCancelPay: body.applyLateCancelPay }),
  ),
);
