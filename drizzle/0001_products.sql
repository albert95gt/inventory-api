CREATE TABLE `products` (
	`id` integer PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`sku` text NOT NULL,
	`unit` text NOT NULL,
	`reorder_point` integer NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "products_reorder_point_check" CHECK("products"."reorder_point" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `products_sku_unique` ON `products` (`sku`);