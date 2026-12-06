# W-9 review and requests

W-9s hold Social Security numbers. Every W-9 is stored encrypted, and every time anyone opens one, approves one or rejects one, it is recorded in the audit log.

## Turning W-9s off

If your agency does not collect W-9s, a coordinator or admin can turn them off: **Management**, **Reminders and locks**, then turn off **Use W-9s**.

While W-9s are off:

- Nobody needs a W-9 to sign up.
- W-9 cards, columns, filters, To-do items, reminders and requests are hidden. The **W-9s** link leaves Management, and the W-9s page says "This agency does not use W-9s."
- Bills, invoice approval and batch sends offer no W-9, and no invoice email carries one.
- No W-9 alerts go out, and **Management**, **Notifications** hides the W-9 alert rows. Their switches are kept.

Stored W-9s are kept. Turning **Use W-9s** back on brings everything back as it was: anyone without an approved W-9 is locked out of sign-ups again at once, and so is anyone whose renewal fell due while W-9s were off. Send a new request with a later due date if they need time.

## Reviewing a W-9

Every new W-9 starts as **Pending review**, whether the person uploaded it in **Profile** or staff uploaded it for them. Until a W-9 is approved, it is never attached to an invoice and it does not count for sign-ups.

1. Open **To-do**. **W-9 to review** lists each W-9 waiting, oldest first. Choose **Review**.

   ![W-9 to review on the To-do page](../images/coordinator-admin/32-w9-review-and-requests-1-desktop.webp)

2. The person's page opens at the **W-9** card, across the full width of the page. The form is drawn on the left, with **Approve** and **Reject** beside it (below it on a phone). Scroll the form to read every page. **Open in new tab** shows it on a page of its own; **Download** saves a copy. Every view and download is logged under your name. Viewing does not save the form on your device: the browser is told not to keep a copy. A downloaded copy is a file on your device, so keeping it safe and deleting it when you are done is up to you.
3. Choose **Approve** or **Reject**.
   - **Approve**: check the **Signature date** against the signature line. It starts as the day the W-9 was uploaded; change it if the form shows another date. It cannot be in the future. Choose **Approve W-9**.
   - **Reject**: enter a **Reason**, such as "Line 2 missing" or "Not signed". Choose **Reject W-9**. The person sees the reason with a link to upload again.

   ![Reviewing a W-9 on the person's page](../images/coordinator-admin/32-w9-review-and-requests-2-desktop.webp)

The person gets an alert either way, in the app and by email or push as your notification settings allow. W-9 alerts never go to vendors.

Earlier W-9s stay in the person's history under **Earlier W-9s**, with their status and dates. Choose **View this W-9** to draw one below its line, or **Open in new tab**. On an approved W-9, **View W-9** does the same.

## Uploading a W-9 for someone

On the person's page (**Management**, **Users**, the person), under the **W-9** card, use **Upload a W-9 for** the person. It must be a PDF. It is stored the same way as one they upload, and it starts as **Pending review**.

## The W-9 sign-up lock

Without an approved W-9, a person cannot sign up for details. Like the billing lock, it locks sign-ups only: they can still sign in, see details, bill work they did and be paid. Their detail page shows the rule, for example "Your W-9 needs to be approved before you can sign up".

You can still assign them to a detail. The W-9 rule shows as a problem, and an override needs a reason, as with any other rule.

W-9s that were on file when review began were approved automatically, with the signature date unknown, so nobody was locked by the update. You can ask for new ones at any time.

## Asking for a new W-9

1. Open **Management**, then **W-9s**.
2. Under **Ask for a new W-9**, choose who: **Everyone**, **A rank**, **A special flag** or **One person**.
3. Choose the **Due date** and, if you like, a **Note** such as "New IRS revision". Choose **Send request**.

   ![Asking for a new W-9](../images/coordinator-admin/32-w9-review-and-requests-3-desktop.webp)

Each person asked gets an alert with the due date, and reminders a week before and the day before. After the due date, anyone asked who does not have a W-9 uploaded after the request and approved is sign-up locked, with the message "A new W-9 was due" and the date. Their old W-9 stays in their history.

**Requests** lists each request with its counts: **Done**, **Pending review**, **Rejected** and **Missing**. Open one to see each person.

## Vendors that need a W-9 signed this year

Some vendors only accept a W-9 signed in the current calendar year. Open the vendor and turn on **Requires a W-9 signed this year**.

- Invoices to that vendor attach a W-9 only when the payee's approved W-9 was signed this calendar year. Otherwise the invoice goes without it.
- The vendor page lists payees with open invoices to the vendor whose W-9 is older, and the invoice page shows a note.
- Deputies see a note when they bill that vendor.
- Billing is never blocked: this only decides whether the W-9 goes with the invoice.
