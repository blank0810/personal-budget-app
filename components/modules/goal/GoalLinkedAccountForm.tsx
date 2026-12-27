'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@/components/ui/select';
import { linkGoalAccountAction } from '@/server/modules/goal/goal.controller';
import { useServerAction } from '@/hooks/use-server-action';
import { Loader2 } from 'lucide-react';
import type { GoalCardData } from './GoalCard';

const NO_ACCOUNT = '__none__';

export interface GoalAccountOption {
	id: string;
	name: string;
	isLiability: boolean;
}

interface GoalLinkedAccountFormProps {
	goal: GoalCardData;
	accounts: GoalAccountOption[];
}

export function GoalLinkedAccountForm({
	goal,
	accounts,
}: GoalLinkedAccountFormProps) {
	const router = useRouter();
	const current = goal.linkedAccount;
	const needsAccount =
		goal.goalType === 'MONTHS_COVERAGE' || goal.isEmergencyFund;
	// '' shows the placeholder when a goal that needs an account has lost it.
	const savedId = current?.id ?? (needsAccount ? '' : NO_ACCOUNT);
	const [selectedId, setSelectedId] = useState(savedId);
	const { execute: linkAccount, isPending } = useServerAction(
		linkGoalAccountAction,
		{
			successMessage: 'Linked account updated',
			onSuccess: () => router.refresh(),
		}
	);

	const options: Array<{ id: string; name: string }> = accounts.filter(
		(a) => !a.isLiability && a.id !== current?.id
	);
	// The current account always shows, even if it is archived or a liability.
	if (current) options.unshift(current);

	const isChanged = selectedId !== savedId;
	let hint = current
		? 'Progress is tracked automatically from this account.'
		: 'Link an account to track progress from its balance.';
	if (isChanged) {
		hint =
			selectedId === NO_ACCOUNT
				? 'Progress stays as it is, and you add contributions yourself.'
				: "Progress will change to this account's full balance.";
	}

	return (
		<form
			className='space-y-2'
			onSubmit={(e) => {
				e.preventDefault();
				linkAccount({
					goalId: goal.id,
					accountId: selectedId === NO_ACCOUNT ? null : selectedId,
				});
			}}
		>
			<Label htmlFor='goal-linked-account'>Linked account</Label>
			<div className='flex gap-2'>
				<Select
					value={selectedId}
					onValueChange={setSelectedId}
					disabled={isPending}
				>
					<SelectTrigger
						id='goal-linked-account'
						aria-describedby='goal-linked-account-hint'
						className='min-w-0 flex-1'
					>
						<SelectValue placeholder='Choose an account' />
					</SelectTrigger>
					<SelectContent>
						{!needsAccount && (
							<SelectItem value={NO_ACCOUNT}>
								No account linked
							</SelectItem>
						)}
						{options.map((a) => (
							<SelectItem key={a.id} value={a.id}>
								{a.name}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				<Button
					type='submit'
					variant='outline'
					disabled={!isChanged || isPending}
				>
					{isPending && (
						<Loader2 className='mr-2 h-4 w-4 animate-spin' />
					)}
					Save
				</Button>
			</div>
			<p
				id='goal-linked-account-hint'
				aria-live='polite'
				className='text-xs text-muted-foreground'
			>
				{hint}
			</p>
		</form>
	);
}
