import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261229105914 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`alter table if exists "ses_newsletter_subscriber" drop constraint if exists "ses_newsletter_subscriber_unsubscribe_token_unique";`);
    this.addSql(`alter table if exists "ses_newsletter_subscriber" drop constraint if exists "ses_newsletter_subscriber_email_unique";`);
    this.addSql(`alter table if exists "ses_newsletter_delivery" drop constraint if exists "ses_newsletter_delivery_campaign_id_subscriber_id_unique";`);
    this.addSql(`create table if not exists "ses_newsletter_campaign" ("id" text not null, "subject" text not null, "preheader" text null, "format" text check ("format" in ('text', 'html')) not null default 'text', "content" text not null default '', "locale" text null, "status" text check ("status" in ('draft', 'scheduled', 'sending', 'paused', 'sent')) not null default 'draft', "scheduled_at" timestamptz null, "started_at" timestamptz null, "finished_at" timestamptz null, "resumed_at" timestamptz null, "note" text null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "ses_newsletter_campaign_pkey" primary key ("id"));`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_ses_newsletter_campaign_deleted_at" ON "ses_newsletter_campaign" ("deleted_at") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_ses_newsletter_campaign_status_scheduled_at" ON "ses_newsletter_campaign" ("status", "scheduled_at") WHERE deleted_at IS NULL;`);

    this.addSql(`create table if not exists "ses_newsletter_delivery" ("id" text not null, "campaign_id" text not null, "subscriber_id" text not null, "status" text check ("status" in ('queued', 'sending', 'sent', 'delivered', 'bounced', 'complained', 'failed', 'unknown', 'skipped')) not null default 'queued', "message_id" text null, "error" text null, "sent_at" timestamptz null, "opened_at" timestamptz null, "clicked_at" timestamptz null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "ses_newsletter_delivery_pkey" primary key ("id"));`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_ses_newsletter_delivery_message_id" ON "ses_newsletter_delivery" ("message_id") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_ses_newsletter_delivery_deleted_at" ON "ses_newsletter_delivery" ("deleted_at") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_ses_newsletter_delivery_campaign_id_subscriber_id_unique" ON "ses_newsletter_delivery" ("campaign_id", "subscriber_id") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_ses_newsletter_delivery_campaign_id_status" ON "ses_newsletter_delivery" ("campaign_id", "status") WHERE deleted_at IS NULL;`);

    this.addSql(`create table if not exists "ses_newsletter_subscriber" ("id" text not null, "email" text not null, "status" text check ("status" in ('pending', 'subscribed', 'unsubscribed', 'bounced', 'complained')) not null default 'pending', "locale" text null, "customer_id" text null, "source" text null, "consent_text" text null, "consented_at" timestamptz null, "confirmed_at" timestamptz null, "unsubscribed_at" timestamptz null, "confirm_hash" text null, "confirm_expires_at" timestamptz null, "confirm_sent_at" timestamptz null, "confirm_requested_at" timestamptz null, "unsubscribe_token" text not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "ses_newsletter_subscriber_pkey" primary key ("id"));`);
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_ses_newsletter_subscriber_email_unique" ON "ses_newsletter_subscriber" ("email") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_ses_newsletter_subscriber_customer_id" ON "ses_newsletter_subscriber" ("customer_id") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_ses_newsletter_subscriber_confirm_hash" ON "ses_newsletter_subscriber" ("confirm_hash") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_ses_newsletter_subscriber_unsubscribe_token_unique" ON "ses_newsletter_subscriber" ("unsubscribe_token") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_ses_newsletter_subscriber_deleted_at" ON "ses_newsletter_subscriber" ("deleted_at") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_ses_newsletter_subscriber_status_locale" ON "ses_newsletter_subscriber" ("status", "locale") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_ses_newsletter_subscriber_confirm_requested_at" ON "ses_newsletter_subscriber" ("confirm_requested_at") WHERE confirm_requested_at is not null and deleted_at is null;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_ses_newsletter_subscriber_confirm_sent_at" ON "ses_newsletter_subscriber" ("confirm_sent_at") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "ses_newsletter_campaign" cascade;`);

    this.addSql(`drop table if exists "ses_newsletter_delivery" cascade;`);

    this.addSql(`drop table if exists "ses_newsletter_subscriber" cascade;`);
  }

}
