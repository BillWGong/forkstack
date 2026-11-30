export default function CliAuthorizedPage() {
  return (
    <section className='card mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-16 text-center'>
      <span className='i-lucide-circle-check text-3xl text-neutral-500' />
      <h1 className='font-medium'>The CLI is signed in</h1>
      <p className='text-sm text-neutral-500'>Go back to your terminal. You can close this tab.</p>
    </section>
  )
}
