# Payments and payment issues

Every unpaid invoice is someone's turn: the vendor's, the deputy's or a coordinator's, until the deputy confirms payment. The deputy's confirmation closes it as paid, shown as **Paid (confirmed by deputy)**; the vendor's own mark is optional.

1. Open **Payments**. The top shows the **Vendor's turn**, **Deputy's turn** and **Coordinator's turn** totals, and **Scheduled to send**: invoices that are approved but not with the vendor yet. These are invoices queued for the vendor's weekly, every-two-weeks or monthly send, and invoices approved without sending. Its **Send invoices** link opens the send page. Nobody's clock runs on these; the vendor's turn starts when the invoice is sent.

   Below, **Scheduled to send** lists each queued invoice with its send day ("Sends Fri, Dec 4"), and **Approved, not sent** lists those approved without sending, with **Send now**.
2. Narrow the lists with **Filters** (on a phone, choose **Filters** to open them), then **Apply**. **Reset** clears them.
   - **Status**: whose turn it is, **Overdue**, **Vendor reports paid**, **Vendor on hold**, **Scheduled to send** (both lists above), or **Vendor not confirmed** (paid invoices the deputy confirmed that the vendor never marked paid; for information only, never overdue and never on the to-do list). Any checked status matches.
   - **Days waiting on this step**: 0 to 7, 8 to 30, over 30, or a custom range.
   - **Vendor** and **Deputy**: type in the search box to find one, then tick as many as you need.
   - **Invoice date**, **Amount** and **Sent to the vendor**.

   The filters are part of the page address, so **Back** keeps them and you can send the link to someone else.

   ![Payments](../images/coordinator-admin/20-payment-responsibility-and-issues-1-desktop.webp)

3. Choose an invoice number to open its timeline, shown above the lists. Choose **Work this invoice** for its actions.

   ![An invoice opened on Payments](../images/coordinator-admin/20-payment-responsibility-and-issues-2-desktop.webp)

4. When a deputy reports non-payment, an issue opens. Choose **Change whose turn**, set **Waiting on** to the person who must act next (the vendor is emailed), add an optional **Note** and choose **Save**. To add a note on its own, choose **Add a note**; tick **Staff only (the deputy does not see it)** to keep it from the deputy.
5. To finish it, choose **Close issue** and pick the **Outcome**: **Paid**, **Resolved, the invoice continues** or **Written off**. The button then reads **Close as paid**, **Resolve issue** or **Write off** to match. A write-off needs a **Reason**.
6. An invoice with no open issue, sent or approved without sending, has **Close**. Pick the **Outcome** (**Paid** or **Written off**), give a **Reason** and choose **Close as paid** or **Write off**.

Overdue vendors can be put on a payment hold. See [Vendors and payment holds](16-vendors-and-payment-holds.md).

## Response times and reminders

**Management**, **Billing and invoices** sets how long each side has before its turn is overdue: **Vendor response time on payment issues (days)** (30 by default), **Deputy response time on payment issues (days)** (30) and **Coordinator response time on payment issues (days)** (7). When the coordinators' turn is overdue, every coordinator and admin gets an alert.

**Management**, **Reminders and locks** has two more settings:

- **Remind vendors about unpaid invoices** (off by default): when the vendor's turn is overdue, its billing emails get one reminder. The invoice's timeline says whether it went.
- **Lock sign-up until a deputy confirms payment**: **Never**, **When the vendor reports paying** (the default) or **For every invoice**. With **When the vendor reports paying**, a deputy who has not confirmed a payment the vendor reported within the deputy response time cannot sign up. **For every invoice** also locks them when a sent invoice has no payment from either side within the vendor and deputy response times added together. An open issue never locks.
