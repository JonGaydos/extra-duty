# Settings

The agency's rules are settings, so changing one needs no programmer. Every change is kept in the audit log.

1. Open **Management**. The sections are:
   - **People**: **Users**, **Ranks**, **Special flags** and **Access review**.
   - **Sign-up rules**: **Seasons and caps**, **Release** (the monthly release day and time), **Sign-up**, **Vendor limits** and **Ops plan review**.
   - **Billing**: **Billing and invoices** and **Reminders and locks**.
   - **Lists**: **Position types**, **Job types**, **Vendor types**, **Payment methods** and **Note presets**.
   - **Agency**: **Agency profile** and **Notifications**.

   ![Management](../images/coordinator-admin/25-settings-1-desktop.webp)

2. Open a section, change the values and save. Each field says what it does.
3. **Seasons and caps** sets the hour caps: any 24 hours, the week and the month, per season. Seasons cannot overlap.

   ![Seasons and caps](../images/coordinator-admin/25-settings-2-desktop.webp)

## Map provider

**Management**, **Map** chooses the map provider for maps and address checks together: **OpenStreetMap** (the default, free, no key) or **Google** (Street, Satellite and Hybrid maps, Google address checks and suggestions as people type). Only admins can change it; coordinators see which one is in use.

1. Choose **Google** and enter the **Browser key** and, if you have one, the **Server key**. Your IT staff make them in Google's console; see the operations guide, "Google Maps".
2. Choose **Save map provider**. The keys are stored encrypted, and the page only says whether each is set. Leave a key blank to keep it.

   ![Map provider](../images/coordinator-admin/25-settings-4-desktop.webp)

If Google cannot be used (no browser key, a key Google refuses, or a key saved before the server's encryption key changed), maps and address checks go back to OpenStreetMap. Coordinators and admins see a note saying why, on this page and above each map; nobody else sees it, and saving is never affected. The change is kept in the audit log, with keys shown only as set or changed.

With Google, the addresses people check and the maps they open go to Google.

Under **Map tiles**, admins set the **Tile address** OpenStreetMap maps load (an https address with {z}, {x} and {y} in it) and the **Attribution**, the credit shown on every map. The attribution always shows as plain text. Coordinators see both but cannot change them.

## Detail reminders

**Management**, **Reminders and locks**, **Remind assigned people before a detail starts** sets when the people on a detail are reminded: any of 72, 48, 24 and 2 hours before the start (72 and 24 by default). Clear every box for no reminders. Each reminder goes by email and push, following the agency's switches for **Detail reminder** under **Notifications** and each person's own choices, and always to the in-app inbox.

- The email has the detail number and title, the vendor, the date and time, the location with an **Open in Maps** link, the person's position and pay, the description, the reminder note, the officer safety notes, the site contact and a link to the detail.
- It goes to everyone on the detail when the reminder time comes, a deputy who has offered their spot included. Backups do not get it. Someone assigned after a reminder went out gets only the later ones.
- If the detail's time changes, the reminders still to come move with it. Canceled and held details get none.
- A confidential detail's email and push say only "Reminder: you are assigned to a confidential detail on <date> at <time>." The app shows the full reminder.

A detail can use its own times or none, and add a note. See [Creating a detail](02-creating-details.md). The reminder's wording is the **Detail reminder** message under **Email messages** on the same page. See [Email messages](36-email-messages.md). Changes to this setting are kept in the audit log.

![Remind assigned people before a detail starts](../images/coordinator-admin/25-settings-3-desktop.webp)

## Invoice review

**Management**, **Billing and invoices**, **Invoice review** decides which invoices wait for a coordinator:

- **Send every invoice right away**: no invoice waits for review.
- **Review invoices whose hours changed** (the default): only invoices where the deputy changed the worked hours wait. The deputy's button reads **Submit for review** instead of **Send invoice**.
- **Review every invoice**: every invoice waits on To-do under **Invoices to review**.

Whatever this setting says, an invoice always waits for review when:

- it is billed again after a coordinator sent it back;
- its times start earlier or end later than the detail's scheduled times (or its flexible times, when it has them) by more than **Billed time allowed past the schedule (minutes)**, on the same page (60 minutes by default);
- its times overlap another detail the same person has billed as worked.

The reason shows on the invoice's timeline as **Held for review** and in the alert to coordinators.

An invoice that does not wait for review still follows the vendor's settings:

- If the vendor's **Email approved invoices to this vendor** switch is off, it is approved but not sent, and stays hidden from the vendor until someone chooses **Send now**.
- If the vendor's invoices go out in batches (**Send approved invoices**, or the vendor's own **Send this vendor's invoices**), it waits for the next batch on the Send invoices page.
- Otherwise it is emailed to the vendor straight away.

For an invoice that is reviewed, the coordinator decides: **Approve and send** or **Approve, don't send**. The vendor's **Email approved invoices to this vendor** switch only decides which of the two is offered first. If the vendor is batched, **Approve and send** becomes **Approve for the next send**, and the invoice waits for the batch. See [Reviewing invoices](18-invoice-review.md) and [Batches and the Send invoices page](19-sending-invoices.md).

The email server and security settings are for admins only. See [Email server and security](31-email-server-and-security.md).
