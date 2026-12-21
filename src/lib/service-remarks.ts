/**
 * Next km service: what to do from the km left until the service. Change the limits here only; the
 * Daily km log table reads them from this file.
 */
export const SERVICE_BOOK_WITHIN_KM = 500;

export type ServiceRemark = "continue" | "book" | "stop";

/** More than 500 km left: continue monitoring; 500 km or less: book now; past the service km: stop using the vehicle. */
export function serviceRemark(kmLeft: number): ServiceRemark {
  if (kmLeft < 0) return "stop";
  if (kmLeft <= SERVICE_BOOK_WITHIN_KM) return "book";
  return "continue";
}

/** Solid colours of each remark: green, yellow, red. */
export const SERVICE_REMARK_STYLE: Record<ServiceRemark, string> = {
  continue: "bg-success text-on-success",
  book: "bg-[#f2c230] text-[#2b1d00]",
  stop: "bg-danger text-on-danger",
};
