import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261229110749 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`alter table if exists "furgonetka_shipment" drop constraint if exists "furgonetka_shipment_fulfillment_id_unique";`);
    this.addSql(`create table if not exists "furgonetka_connection" ("id" text not null, "access_token" text null, "refresh_token" text null, "expires_at" timestamptz null, "company_id" text null, "company_name" text null, "connected_at" timestamptz null, "state_hash" text null, "state_expires_at" timestamptz null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "furgonetka_connection_pkey" primary key ("id"));`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_furgonetka_connection_deleted_at" ON "furgonetka_connection" ("deleted_at") WHERE deleted_at IS NULL;`);

    this.addSql(`create table if not exists "furgonetka_shipment" ("id" text not null, "fulfillment_id" text not null, "order_id" text not null, "environment" text not null, "company_id" text null, "status" text check ("status" in ('problem', 'draft', 'ordering', 'ordered', 'in_transit', 'delivered', 'returned', 'canceled')) not null default 'problem', "service" text not null, "service_id" integer null, "delivery" text check ("delivery" in ('address', 'point')) not null, "point_id" text null, "parcels" jsonb not null, "estimated" boolean not null default false, "contents" text null, "cod_amount" real null, "package_id" text null, "order_uuid" text null, "order_sent_at" timestamptz null, "cancel_uuid" text null, "cancel_requested_at" timestamptz null, "price_gross" real null, "price_net" real null, "price_info" text null, "tracking" jsonb null, "error" text null, "issues" jsonb null, "ordered_at" timestamptz null, "synced_at" timestamptz null, "applied_status" text null, "busy_token" text null, "busy_until" timestamptz null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "furgonetka_shipment_pkey" primary key ("id"));`);
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_furgonetka_shipment_fulfillment_id_unique" ON "furgonetka_shipment" ("fulfillment_id") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_furgonetka_shipment_order_id" ON "furgonetka_shipment" ("order_id") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_furgonetka_shipment_deleted_at" ON "furgonetka_shipment" ("deleted_at") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_furgonetka_shipment_status_synced_at" ON "furgonetka_shipment" ("status", "synced_at") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "furgonetka_connection" cascade;`);

    this.addSql(`drop table if exists "furgonetka_shipment" cascade;`);
  }

}
