<script lang="ts">
	import type { PaycheckStatus } from '$lib/server/repo/paychecks';

	let { status }: { status: PaycheckStatus } = $props();

	const styles: Record<PaycheckStatus, [string, string]> = {
		planned: ['Planned', 'bg-accent-tint text-accent'],
		partial: ['In progress', 'bg-warning-tint text-warning-ink'],
		confirmed: ['All done', 'bg-good-tint text-good']
	};
	const style = $derived(styles[status]);
</script>

<span class="pill {style[1]}">{style[0]}</span>
