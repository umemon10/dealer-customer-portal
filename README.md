# dealer-customer-portal

The customer portal where dealer-network customers view and cancel service appointments. It's a static site that calls [dealer-appointments-api](https://github.com/cherryjain-msft/dealer-appointments-api).

> Fictional demo app.

## Run it locally

Requires Node.js 20 or later. There are no dependencies to install.

1. In `dealer-appointments-api`, run `npm start`. The API runs at http://localhost:4000.
2. In this repo, run `npm start` and open http://localhost:5173.

The API address is set in `public/config.js`.

```bash
npm test
```

## How it works

| File | Purpose |
| --- | --- |
| `public/app.js` | Loads appointments, renders both lists and handles the cancel dialog. |
| `public/appointment-view.js` | Pure display rules: canonical status labels, 90-day history, API cancellation metadata validation and exact deadline formatting. Shared with the tests. |
| `public/config.js` | API base URL. |
| `server.js` | Static file server for local development. |

## Related repositories

- [dealer-appointments-api](https://github.com/cherryjain-msft/dealer-appointments-api): appointment data and cancellation.
- [dealer-help-center](https://github.com/cherryjain-msft/dealer-help-center): customer help articles.

## Cancellation contract and rollout

Deploy the coordinated `dealer-appointments-api` change **before** this portal.
Appointment list/detail and successful cancellation responses must include:

```json
{
  "cancellation": {
    "allowed": true,
    "deadline": "2026-03-02T09:15:00.000Z",
    "reason": null,
    "reasonCode": null
  }
}
```

The API owns eligibility and computes the inclusive deadline. The portal does
not calculate its own cancellation window. It displays the full deadline in UTC,
disables a stale action after that instant, and rechecks before opening or
confirming the dialog. The POST still makes the authoritative decision when
appointment status or server time has changed.

Policy refusals are HTTP 409 with `{error, cancellation}`. Refused metadata has
`allowed: false`, the same deadline, a customer-facing `reason` including the next
action, and one of `cutoff_passed`, `checked_in`, `in_service`,
`ready_for_pickup`, `completed`, `canceled`, `no_show`, or `status_not_cancelable`
as `reasonCode`. The portal displays this reason verbatim and refreshes the list.
Missing or malformed metadata disables online cancellation with an explicit
unavailable message and dealer contact guidance; it never falls back to local
eligibility. A malformed 409 also gets this unavailable message, not a generic
technical retry. Unexpected HTTP/network failures retain the technical error.

`completed`, `canceled`, and `no_show` appear in Past and canceled through
90 days after the appointment's start (including the boundary); other statuses
remain Upcoming. Unknown statuses display "Status unavailable," not raw codes.
Successful cancellation still refreshes the list to show canonical `canceled`.

The focused fixtures in `test/fixtures/appointments.json` use the boundary and
status response shapes and exact refusal copy from API revision
`b8ade6380e6273be4106ddea27d81d58b4fc17da`.
