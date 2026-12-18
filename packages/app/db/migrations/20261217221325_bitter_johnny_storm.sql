CREATE TABLE `rebase_settings` (
	`userId` text PRIMARY KEY NOT NULL,
	`allowUnsignedRebases` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
