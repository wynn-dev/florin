ALTER TABLE `transactions` ADD `history_after` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE TABLE `__new_transactions` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`history_after` integer DEFAULT 0 NOT NULL,
	`status_before_match` text,
	`pending_bank_date` text,
	`pending_bank_amount` integer,
	`account_id` integer NOT NULL,
	`date` text NOT NULL,
	`amount` integer NOT NULL,
	`payee_id` integer,
	`category_id` integer,
	`notes` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'cleared' NOT NULL,
	`transfer_id` integer,
	`imported_id` text,
	`imported_payee` text,
	`booked_date` text,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	CONSTRAINT `fk_transactions_account_id_accounts_id_fk` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_transactions_payee_id_payees_id_fk` FOREIGN KEY (`payee_id`) REFERENCES `payees`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_transactions_category_id_categories_id_fk` FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON DELETE SET NULL,
	CONSTRAINT "transaction_id_safe" CHECK("id" <= 9007199254740991)
);
--> statement-breakpoint
WITH recorded AS MATERIALIZED (
  SELECT entity_id, min(id) FILTER (WHERE action = 'create') AS first_create,
    max(id) FILTER (WHERE action = 'create') AS last_create,
    min(actor = 'bank-sync' OR actor GLOB 'bank-sync:*') FILTER (WHERE action = 'create') AS bank_created,
    max(id) FILTER (WHERE action = 'delete') AS last_delete
  FROM changes
  WHERE entity = 'transaction' AND action IN ('create', 'delete') AND entity_id IS NOT NULL
  GROUP BY entity_id
), events AS (
  SELECT id, action, entity, entity_id,
    min(CASE WHEN action IN ('create', 'update') THEN
      CASE WHEN entity = 'account' THEN 0 ELSE entity_id END
    END) OVER (ORDER BY id ROWS BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING) AS later_source
  FROM changes
  WHERE entity IN ('account', 'transaction') AND related_id IS NULL
), losses AS MATERIALIZED (
  SELECT id, later_source, CASE WHEN action = 'delete' THEN 0 ELSE entity_id END AS survivor,
    CASE WHEN entity = 'transaction' THEN entity_id END AS source_id
  FROM events WHERE later_source IS NOT NULL AND
    (action = 'delete' OR (entity = 'transaction' AND action = 'update' AND entity_id IS NOT NULL))
), thresholds AS (
  SELECT max(survivor, later_source) + 1 AS first_id, id AS loss FROM losses
  UNION ALL SELECT id, 0 FROM transactions
), bounds AS (
  SELECT first_id, max(max(loss)) OVER (ORDER BY first_id) AS cutoff
  FROM thresholds GROUP BY first_id
), logged_bound AS (
  SELECT coalesce(max(losses.id), 0) AS cutoff,
    coalesce(max(losses.id) FILTER (WHERE source_id IS NULL), 0) AS unattributed_delete
  FROM losses
  LEFT JOIN recorded ON recorded.entity_id = source_id AND first_create < losses.id
  WHERE first_create IS NULL
)
INSERT INTO `__new_transactions`(`id`, `account_id`, `date`, `amount`, `payee_id`, `category_id`, `notes`, `status`, `transfer_id`, `imported_id`, `imported_payee`, `booked_date`, `created_at`, `history_after`)
SELECT t.id, `account_id`, `date`, `amount`, `payee_id`, `category_id`, `notes`, `status`, `transfer_id`, `imported_id`, `imported_payee`, `booked_date`, `created_at`,
  CASE WHEN last_create IS NULL THEN bounds.cutoff
    WHEN bank_created AND t.imported_id IS NOT NULL
      AND last_create > max(unattributed_delete, coalesce(last_delete, 0)) THEN last_create - 1
    ELSE max(last_create - 1, min(bounds.cutoff, max(logged_bound.cutoff, coalesce(last_delete, 0)))) END
FROM transactions t JOIN bounds ON first_id = t.id
LEFT JOIN recorded ON entity_id = t.id CROSS JOIN logged_bound;--> statement-breakpoint
DROP TABLE `transactions`;--> statement-breakpoint
ALTER TABLE `__new_transactions` RENAME TO `transactions`;--> statement-breakpoint
UPDATE sqlite_sequence SET seq = min(9007199254740991, max(
  seq,
  coalesce((SELECT max(entity_id) FROM changes WHERE entity = 'transaction'), 0),
  coalesce((SELECT max(related_id) FROM changes WHERE entity = 'transaction'), 0),
  coalesce((SELECT max(transfer_id) FROM transactions), 0)
) + 281474976710656) WHERE name = 'transactions' AND (seq > 0 OR EXISTS (SELECT 1 FROM changes));--> statement-breakpoint
CREATE INDEX `transactions_account_date` ON `transactions` (`account_id`,`date`);--> statement-breakpoint
CREATE INDEX `transactions_date` ON `transactions` (`date`);--> statement-breakpoint
CREATE INDEX `transactions_category` ON `transactions` (`category_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_account_imported` ON `transactions` (`account_id`,`imported_id`);
