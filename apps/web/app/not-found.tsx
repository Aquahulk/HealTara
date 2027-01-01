import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Page Not Found | HealTara',
  description: 'The page you are looking for could not be found on HealTara.',
};

export default function NotFound() {
  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100 flex items-center justify-center px-4">
      <div className="text-center max-w-md">
        {/* Old: <div className="text-6xl mb-4">🏥</div> */}<img src="/logo.svg" alt="HealTara" className="h-20 w-auto mx-auto mb-4 object-contain" />
        <h1 className="text-4xl font-bold text-gray-800 mb-4">Page Not Found</h1>
        <p className="text-gray-600 mb-6">
          The doctor, hospital or page you are looking for could not be found.
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <a href="/" className="bg-blue-600 hover:bg-blue-700 text-white font-bold py-3 px-6 rounded-lg transition-all duration-200">
            Return to Homepage
          </a>
          <a href="/doctors" className="bg-white hover:bg-gray-50 text-blue-700 font-bold py-3 px-6 rounded-lg border border-blue-200 transition-all duration-200">
            Find a Doctor
          </a>
          <a href="/hospitals" className="bg-white hover:bg-gray-50 text-blue-700 font-bold py-3 px-6 rounded-lg border border-blue-200 transition-all duration-200">
            Find a Hospital
          </a>
        </div>
      </div>
    </div>
  );
}
