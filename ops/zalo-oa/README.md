# Zalo reminders (OGC-ADR-067)

OGC queues reminders (`notify_outbox`); the notify worker sends them from **OGC's Official Account**
as **ZBS template messages by phone number**, 06:00–22:00 Viet Nam time.

## 1. Zalo side (owner)
1. OGC's OA is verified, and linked to the Zalo App "OGC Learning" (developers.zalo.me → app →
   Official Account → link). In the app's OA settings, add the callback
   `https://app.ogc.eduos.vn/zalo-oa`.
2. A ZBS account for the OA with a balance (each message is charged).
3. Register four **transaction** templates (ZBS account → Mẫu tin → Tạo mẫu), with these
   parameters **exactly** (each value is at most 30 characters, `time` 40), and a button that
   opens OGC (the Mini App or https://app.ogc.eduos.vn):

| event | suggested text | parameters |
|---|---|---|
| `letter` | `<learner_name>` vừa nhận thư động viên từ `<sender>` tại `<school>`. Mở OGC để đọc thư. | learner_name, sender, school |
| `course_due` | Khoá học `<course_name>` của `<learner_name>` `<status>` (hạn `<due_date>`). | learner_name, course_name, status, due_date, school |
| `tuition_due` | Học phí của `<learner_name>` tại `<school>`: hoá đơn `<invoice_no>`, còn `<amount>`, hạn `<due_date>`. | learner_name, invoice_no, amount, due_date, school |
| `schedule_change` | `<change>` lớp `<class_name>` của `<learner_name>`: `<time>`. | learner_name, class_name, change, time, school |
| `class_report` (TR-1, optional fifth) | `<learner_name>` vừa học lớp `<class_name>` tại `<school>`: `<attendance>`, `<stars>`, `<answers>`. | learner_name, class_name, attendance, stars, answers, school |

   `status` is "sắp đến hạn" or "đã quá hạn"; `change` is "Đổi lịch" or "Học bù"; `sender` is
   "Thầy cô", "Gia đình" or "Trung tâm". No letter text is ever sent.

## 2. Relay
Zalo's servers may answer only Vietnamese IPs. Add the send host to the relay's filter (on the
relay server, then restart tinyproxy) — `setup-tinyproxy.sh` now includes it:

    echo '^business\.openapi\.zalo\.me$' | sudo tee -a /etc/tinyproxy/ogc-filter && sudo systemctl restart tinyproxy

## 3. VM2 (owner)
    # after deploying the release with migration 0033
    W=/opt/ogc-platform/current
    cd $W/services/api
    sudo install -m 600 /dev/null /etc/ogc/zalo-oa.json
    echo '{"templates":{},"dry_run":true}' | sudo tee /etc/ogc/zalo-oa.json >/dev/null
    sudo bash -c 'set -a; . /etc/ogc/iios-mock.env; set +a; OGC_ZALO_OA_FILE=/etc/ogc/zalo-oa.json node dist/notifyWorker.mjs connect'
    #   open the printed link signed in as an OA admin, allow; the page shows the code — then:
    sudo bash -c 'set -a; . /etc/ogc/iios-mock.env; set +a; OGC_ZALO_OA_FILE=/etc/ogc/zalo-oa.json node dist/notifyWorker.mjs connect CODE'
    sudo cp $W/ops/zalo-oa/ogc-notify-worker.{service,timer} /etc/systemd/system/
    sudo systemctl daemon-reload && sudo systemctl enable --now ogc-notify-worker.timer
    sudo bash -c 'set -a; . /etc/ogc/iios-mock.env; . /etc/ogc/migrate.env; set +a; OGC_ZALO_OA_FILE=/etc/ogc/zalo-oa.json node dist/notifyWorker.mjs status'

Template ids go into `/etc/ogc/zalo-oa.json` → `"templates": {"letter": "…", "course_due": "…", …}`
(edit with `sudo nano`; keep the `tokens` block). While `"dry_run": true` the worker queues and
logs but sends nothing (messages show "Không gửi" / "dry run"); remove it to start sending.
A missing template only skips that event.

Logs: `journalctl -u ogc-notify-worker -n 50`.
