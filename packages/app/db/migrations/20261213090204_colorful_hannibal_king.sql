CREATE TABLE `extras_fork` (
	`userId` text NOT NULL,
	`fork` text NOT NULL,
	`deleteEnabledAt` integer,
	`syncEnabledAt` integer,
	`mergedScanAt` integer,
	`createdAt` integer NOT NULL,
	PRIMARY KEY(`userId`, `fork`),
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `extras_pr` (
	`userId` text NOT NULL,
	`prId` text NOT NULL,
	`fork` text NOT NULL,
	`headRef` text NOT NULL,
	`headOid` text,
	`mergedAt` integer NOT NULL,
	`branchHandledAt` integer,
	`defaultHandledAt` integer,
	`createdAt` integer NOT NULL,
	PRIMARY KEY(`userId`, `prId`),
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `stack` ADD `restackHeads` text;