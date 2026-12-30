import React from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import PortfolioWizard from '../../../src/pages/PortfolioWizard';

document.body.innerHTML = '<div id="test-root"></div>';
createRoot(document.getElementById('test-root')!).render(
  <QueryClientProvider client={new QueryClient()}>
    <PortfolioWizard onNavigate={() => {}} publicKey="GDVEU3DD4KOFECV66VIHWEZOYX4ZKR3WV27L464SIIPOU2IUI3JCZA57" />
  </QueryClientProvider>,
);
