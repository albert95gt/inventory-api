CREATE TABLE `stock_movements` (
	`id` integer PRIMARY KEY NOT NULL,
	`product_id` integer NOT NULL,
	`kind` text NOT NULL,
	`direction` text,
	`quantity` integer NOT NULL,
	`note` text,
	`corrects_movement_id` integer,
	`recorded_by` integer NOT NULL,
	`recorded_at` integer NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`corrects_movement_id`) REFERENCES `stock_movements`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`recorded_by`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "stock_movements_quantity_check" CHECK("stock_movements"."quantity" > 0),
	CONSTRAINT "stock_movements_direction_check" CHECK(("stock_movements"."direction" is not null) = ("stock_movements"."kind" = 'correction')),
	CONSTRAINT "stock_movements_note_check" CHECK("stock_movements"."note" is not null or "stock_movements"."kind" <> 'correction')
);
--> statement-breakpoint
CREATE INDEX `stock_movements_product_id_idx` ON `stock_movements` (`product_id`);