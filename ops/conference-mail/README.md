# Conference mail worker (PTC-2)

Sends the e-mails of parent–teacher conferences to families, from the same mailbox as the sign-in
codes (`OGC_MAIL_PROVIDER` … in `/etc/ogc/iios-mock.env`; today `ogc@eduos.vn` over SMTP):

| Mail | When it is queued | Sent when |
|---|---|---|
| Invitation to book | a manager presses "E-mail families without a booking" (at most every 12 h) | the next run, unless the family has booked since or booking closed |
| Confirmation | a booking is made (by the family, the front desk or a teacher) | the next run, unless cancelled since |
| Cancellation | a booking is cancelled, or the conference is | the next run |
| Reminder | with the booking, for 24 h before the meeting (none when it is sooner than ~26 h) | then, unless cancelled |
| Notes sent | the teacher presses "Send to the family" | the next run — the mail holds no note, only a link |

- Every verified guardian of the student gets one (both parents). The address is the guardian's
  sign-in e-mail in IIOS (linked, else invited); none for a guardian whose access was removed, or
  who signs in with Zalo only (counted as "no address").
- A conference's settings have "E-mail families"; off, nothing is sent.
- Mails go out 06:00–21:59 Viet Nam time, at most 120 per run (Google Workspace allows ~2,000 a
  day per mailbox); a failed send is retried after 10 min, 1 h, 6 h.
- The queue (`k12_conference_mail`) keeps ids only; addresses are never stored or printed.

## Chat summary (CH-1b)

Each run also sends the daily e-mail of unread staff-chat messages (`chatDigest.ts`): once a Viet
Nam day, 16:00–21:59, to a member of staff with messages from others they have not read (at least
30 minutes old, newer than their last summary). It lists conversations and counts — never a
message's words — and links to `/chat`. Each person turns it off in Chat ("E-mail me a summary…").
`status` prints `chat_digest` (people, off, sent today). Nothing to install: same timer.

## Install (owner, on VM2, once, after the release with migration 0111)

```
sudo cp /opt/ogc-platform/current/ops/conference-mail/ogc-conference-mail.{service,timer} /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now ogc-conference-mail.timer
```

Check the mailbox first (sends one sample mail; use your own address):

```
sudo bash -c 'set -a; . /etc/ogc/iios-mock.env; . /etc/ogc/migrate.env; set +a; cd /opt/ogc-platform/current/services/api && node dist/mailWorker.mjs test you@example.com'
```

Queue counts, and the last runs:

```
sudo bash -c 'set -a; . /etc/ogc/iios-mock.env; . /etc/ogc/migrate.env; set +a; cd /opt/ogc-platform/current/services/api && node dist/mailWorker.mjs status'; journalctl -u ogc-conference-mail -n 20 --no-pager
```

To write and count without sending, add `Environment=OGC_MAIL_DRY_RUN=1` to the service.
