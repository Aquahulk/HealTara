'use client';

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100 flex items-center justify-center px-4">
      <div className="text-center max-w-md">
        <div className="text-6xl mb-4">🩺</div>
        <h1 className="text-3xl font-bold text-gray-800 mb-4">Something went wrong</h1>
        <p className="text-gray-600 mb-6">
          We could not load this page right now. Please try again in a moment.
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <button
            onClick={() => reset()}
            className="bg-blue-600 hover:bg-blue-700 text-white font-bold py-3 px-6 rounded-lg transition-all duration-200"
          >
            Try Again
          </button>
          <a href="/" className="bg-white hover:bg-gray-50 text-blue-700 font-bold py-3 px-6 rounded-lg border border-blue-200 transition-all duration-200">
            Return to Homepage
          </a>
        </div>
      </div>
    </div>
  );
}
