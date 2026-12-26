PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_products` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`sku` text NOT NULL,
	`unit` text NOT NULL,
	`reorder_point` integer NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "products_reorder_point_check" CHECK("__new_products"."reorder_point" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_products`("id", "name", "sku", "unit", "reorder_point", "created_at") SELECT "id", "name", "sku", "unit", "reorder_point", "created_at" FROM `products`;--> statement-breakpoint
DROP TABLE `products`;--> statement-breakpoint
ALTER TABLE `__new_products` RENAME TO `products`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `products_sku_unique` ON `products` (`sku`);