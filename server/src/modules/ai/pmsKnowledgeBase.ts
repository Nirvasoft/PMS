export interface PmsGuideEntry {
  id: string;
  section: string;
  title: string;
  titleMy: string;
  route: string;
  routePatterns: string[];
  permissions: string[]; // empty = available to all logged-in users
  summaryEn: string;
  summaryMy: string;
  stepsEn: string[];
  stepsMy: string[];
  keywords: string[];
  suggestedQuestionsEn: string[];
  suggestedQuestionsMy: string[];
}

export const PMS_KNOWLEDGE_BASE: PmsGuideEntry[] = [
  {
    id: 'getting-started',
    section: 'Overview',
    title: 'Dashboard & Getting Started Flow',
    titleMy: 'Dashboard နှင့် စတင်အသုံးပြုပုံ အဆင့်ဆင့်',
    route: '/dashboard',
    routePatterns: ['/dashboard'],
    permissions: ['dashboard.view'],
    summaryEn: 'The main PMS workflow follows: Company & Currency Setup -> Properties & Floors -> P-Units -> Charge Types -> Tenants -> Leases -> Billing Schedules (Review & Confirm) -> Run Billing & Invoices -> Receipts.',
    summaryMy: 'PMS စနစ်၏ အခြေခံလုပ်ငန်းစဉ်မှာ: Company & Currency Setup -> Properties & Floors -> P-Units (အခန်းများ) -> Charge Types -> Tenants (ငှားရမ်းသူများ) -> Leases (စာချုပ်များ) -> Billing Schedules (Review & Confirm) -> Invoices (Run Billing) -> Receipts (ငွေလက်ခံ) အစဉ်အတိုင်း ဖြစ်ပါသည်။',
    stepsEn: [
      'Select your Active Property from the top of the left sidebar.',
      'Set up Currency Rates (Organization -> Currency Setup) and Prefix Setup if needed.',
      'Create Properties, configure Floor Setup, and add P-Units inside Property Detail.',
      'Add Charge Categories, Charge Types, and Tenants.',
      'Create and Activate Leases — activating a lease automatically generates recurring Billing Schedules.',
      'Each billing period, review schedules in Billing -> Schedules -> Review & Confirm, then click Run Billing in Billing -> Invoices.',
    ],
    stepsMy: [
      'ဘယ်ဘက် Sidebar အပေါ်ဆုံးရှိ Active Property တွင် မိမိလုပ်ဆောင်မည့် Property ကို ရွေးပါ။',
      'Organization -> Currency Setup တွင် Base Currency နှင့် ငွေလဲနှုန်းများ သတ်မှတ်ပါ။',
      'Organization -> Properties တွင် Property ဖန်တီးပြီး အထဲရှိ Floor Setup နှင့် P-Units (အခန်းများ) ထည့်ပါ။',
      'Billing -> Charge Categories / Charge Types နှင့် Organization -> Tenants (ငှားရမ်းသူများ) ထည့်ပါ။',
      'Organization -> Leases တွင် စာချုပ်ဖန်တီးပြီး Activate လုပ်ပါ (Billing Schedules များ အလိုအလျောက် ဖန်တီးပေးပါမည်)။',
      'လစဉ် Billing -> Schedules -> Review & Confirm တွင် စစ်ဆေးအတည်ပြုပြီး Billing -> Invoices -> Run Billing ဖြင့် ငွေတောင်းခံလွှာ ထုတ်ပါ။',
    ],
    keywords: [
      'pms', 'start', 'getting started', 'overview', 'workflow', 'how to use', 'begin', 'setup', 'flow', 'dashboard', 'summary',
      'စတင်', 'သုံးနည်း', 'အသုံးပြုနည်း', 'အသုံးပြုပုံ', 'ဘယ်လိုသုံး', 'အစအဆုံး', 'လုပ်ငန်းစဉ်', 'ဘယ်ကစ', 'မသိ', 'လမ်းညွှန်', 'အခြေအနေ',
    ],
    suggestedQuestionsEn: [
      'Give me a live summary of my accessible modules',
      'What is the step-by-step workflow to get started?',
    ],
    suggestedQuestionsMy: [
      'လက်ရှိ ကျွန်တော်ကြည့်ခွင့်ရှိတဲ့ အချက်အလက် အကျဉ်းချုပ် ပြပေးပါ',
      'စနစ်ကို ဘယ်အဆင့်ကနေ စသုံးရမလဲ?',
    ],
  },
  {
    id: 'properties-units',
    section: 'Organization',
    title: 'Properties, Floor Setup & P-Units',
    titleMy: 'Properties, အထပ်များ (Floor Setup) နှင့် အခန်းများ (P-Units)',
    route: '/admin/properties',
    routePatterns: ['/admin/properties'],
    permissions: ['properties.read', 'unit.read'],
    summaryEn: 'Manage buildings/properties, configure Floor levels, organize Towers/Blocks, and create or bulk-create P-Units with Floor Plan, List, and Grid views. Dynamic stat pills update Total, status counts, and Occupancy % as you filter.',
    summaryMy: 'အဆောက်အဦ (Property) များ၊ အထပ် (Floor Setup) များ၊ Tower/Block များနှင့် အခန်း (P-Units) များကို Floor Plan / List / Grid ပုံစံ ၃ မျိုးဖြင့် စီမံခန့်ခွဲနိုင်ပါသည်။ Filter ပြောင်းတိုင်း Total, Status count နှင့် Occupancy % အလိုအလျောက် update ဖြစ်ပါသည်။',
    stepsEn: [
      'Go to Organization -> Properties and click a property to open Property Detail.',
      'Open the Floor Setup tab first to define floor numbers and labels (e.g. Ground Floor, 1F, 2F).',
      'Open the P-Units tab to add individual units (+ Add P-Unit) or multiple units at once (Bulk Create).',
      'Use Tower, Floor, Unit Type, Status pills, or Search to filter units — the Total, Status counts, and Occupancy % update dynamically.',
    ],
    stepsMy: [
      'Organization -> Properties သို့သွားပြီး Property တစ်ခုကို နှိပ်၍ Property Detail ဖွင့်ပါ။',
      'Floor Setup tab တွင် အထပ်နံပါတ်နှင့် အထပ်အမည်များ (ဥပမာ Ground Floor, 1F, 2F) အရင်သတ်မှတ်ပါ။',
      'P-Units tab တွင် + Add P-Unit (တစ်ခန်းချင်း) သို့မဟုတ် Bulk Create (အခန်းအများကြီး တစ်ပြိုင်တည်း) ထည့်နိုင်ပါသည်။',
      'Tower, Floor, Unit Type, Status pill များဖြင့် စစ်ထုတ်ကြည့်နိုင်ပြီး Total, Status count နှင့် Occupancy % များ အလိုအလျောက် ပြောင်းလဲပြပေးပါသည်။',
    ],
    keywords: [
      'property', 'properties', 'floor', 'floor setup', 'unit', 'p-unit', 'punit', 'tower', 'block', 'room', 'bulk create', 'occupancy', 'vacant', 'available',
      'အဆောက်အဦ', 'အထပ်', 'အခန်း', 'ယူနစ်', 'အခန်းလွတ်', 'အခန်းထည့်',
    ],
    suggestedQuestionsEn: [
      'How many available units do we have by floor and what is our occupancy rate?',
      'How do I add floors and bulk-create P-Units?',
      'How do I change unit status between Available and Reserved?',
    ],
    suggestedQuestionsMy: [
      'Floor အလိုက် အခန်းလွတ် ဘယ်နှခန်းကျန်ပြီး Occupancy ဘယ်လောက် % ရှိလဲ?',
      'Floor အသစ်ထည့်ပြီး P-Units တွေ အများကြီး တစ်ခါတည်း ဘယ်လိုထည့်မလဲ?',
      'Unit status ကို Available / Reserved ဘယ်လိုပြောင်းမလဲ?',
    ],
  },
  {
    id: 'currency-prefix-company',
    section: 'Organization',
    title: 'Company, Currency Setup & Prefix Setup',
    titleMy: 'Company, Currency Setup နှင့် Prefix Setup',
    route: '/admin/billing/currency-rates',
    routePatterns: ['/admin/company', '/admin/billing/currency-rates', '/admin/prefix-setup'],
    permissions: ['company.read', 'currency-rate.read', 'prefix-setup.read'],
    summaryEn: 'Configure company details & enabled feature modules (Company), set each property’s Base Currency and exchange rates (Currency Setup), and define document numbering prefixes (Prefix Setup).',
    summaryMy: 'ကုမ္ပဏီအချက်အလက်နှင့် ဖွင့်/ပိတ်မည့် Feature modules များ (Company)၊ Property အလိုက် Base Currency နှင့် ငွေလဲနှုန်းများ (Currency Setup)၊ Invoice/Lease/Receipt နံပါတ်ပုံစံများ (Prefix Setup) ကို သတ်မှတ်ရပါသည်။',
    stepsEn: [
      'Open Organization -> Company to update company info or toggle optional modules (CRM, Parking, Maintenance, Mall, Condo).',
      'Open Organization -> Currency Setup to mark your Base Currency (e.g. MMK) and add exchange rates (e.g. USD) with multiply/divide operator.',
      'Open Organization -> Prefix Setup to configure automatic numbering prefixes for Invoices, Leases, Receipts, and Tenants.',
    ],
    stepsMy: [
      'Organization -> Company တွင် ကုမ္ပဏီအချက်အလက်နှင့် မသုံးသော module များ (CRM, Parking, Condo စသည်) ကို ဖွင့်/ပိတ် လုပ်နိုင်ပါသည်။',
      'Organization -> Currency Setup တွင် Property ၏ Base Currency နှင့် ငွေလဲနှုန်းများ (Multiply / Divide) သတ်မှတ်ပါ။',
      'Organization -> Prefix Setup တွင် Invoice, Lease, Receipt နံပါတ်အစ စာလုံးပုံစံများ သတ်မှတ်နိုင်ပါသည်။',
    ],
    keywords: [
      'company', 'feature', 'module', 'currency', 'base currency', 'exchange rate', 'rate', 'prefix', 'sequence', 'numbering',
      'ကုမ္ပဏီ', 'ငွေကြေး', 'ငွေလဲနှုန်း', 'နံပါတ်',
    ],
    suggestedQuestionsEn: [
      'Where do I configure Base Currency and exchange rates?',
      'How do I turn off unused modules like Condo or Parking?',
      'How do I customize Invoice or Lease numbering prefixes?',
    ],
    suggestedQuestionsMy: [
      'Base Currency နဲ့ ငွေလဲနှုန်းကို ဘယ်မှာသတ်မှတ်ရမလဲ?',
      'မသုံးတဲ့ module တွေ (Condo, Parking စသည်) ကို ဘယ်လိုပိတ်ထားမလဲ?',
      'Invoice / Lease နံပါတ်အစ Prefix ကို ဘယ်လိုပြင်မလဲ?',
    ],
  },
  {
    id: 'tenants',
    section: 'Organization',
    title: 'Tenants & KYC Requirements',
    titleMy: 'Tenants (ငှားရမ်းသူများ) နှင့် KYC',
    route: '/admin/tenants',
    routePatterns: ['/admin/tenants'],
    permissions: ['tenants.read'],
    summaryEn: 'Create and manage Individual or Company tenants, auto-bind Base Currency on New Tenant, manage KYC document checklists, and merge duplicate tenants.',
    summaryMy: 'တစ်ဦးချင်း (Individual) သို့မဟုတ် ကုမ္ပဏီ (Company) ငှားရမ်းသူများ ထည့်သွင်းခြင်း၊ New Tenant တွင် Base Currency အလိုအလျောက် ချိတ်ပေးခြင်း၊ KYC အထောက်အထား စစ်ဆေးခြင်းနှင့် duplicate tenant ပေါင်းခြင်းများ လုပ်ဆောင်နိုင်ပါသည်။',
    stepsEn: [
      'Go to Organization -> Tenants and click + New Tenant.',
      'Choose Individual or Company, enter tenant code/name and contact details.',
      'Currency automatically defaults to the property Base Currency (change only if needed).',
      'Save the tenant — you can now link this tenant when creating a Lease.',
    ],
    stepsMy: [
      'Organization -> Tenants သို့သွားပြီး + New Tenant ကို နှိပ်ပါ။',
      'Individual သို့မဟုတ် Company ရွေးချယ်ပြီး အမည်နှင့် ဆက်သွယ်ရန်အချက်အလက်များ ဖြည့်ပါ။',
      'Currency သည် Property ၏ Base Currency ကို အလိုအလျောက် ချိတ်ပေးထားပါသည် (လိုအပ်မှ ပြောင်းနိုင်ပါသည်)။',
      'သိမ်းဆည်းပြီးပါက Lease ဖန်တီးချိန်တွင် ဤ Tenant ကို ရွေးချယ်အသုံးပြုနိုင်ပါသည်။',
    ],
    keywords: [
      'tenant', 'tenants', 'customer', 'lessee', 'kyc', 'merge tenant', 'individual', 'company tenant',
      'ငှားရမ်းသူ', 'အခန်းငှား', 'ကာစတန်မာ', 'တဲနန့်',
    ],
    suggestedQuestionsEn: [
      'How many active tenants do we currently have?',
      'How do I add a new tenant?',
      'How do I manage KYC requirements or merge duplicate tenants?',
    ],
    suggestedQuestionsMy: [
      'လက်ရှိ Tenant စုစုပေါင်း ဘယ်နှဦးရှိလဲ?',
      'Tenant အသစ် ဘယ်လိုထည့်ရမလဲ?',
      'Tenant KYC အထောက်အထားတွေ ဘယ်မှာသတ်မှတ်ရမလဲ?',
    ],
  },
  {
    id: 'leases',
    section: 'Organization',
    title: 'Leases & General Import',
    titleMy: 'Leases (အငှားစာချုပ်များ) နှင့် General Import',
    route: '/admin/leases',
    routePatterns: ['/admin/leases'],
    permissions: ['leases.read'],
    summaryEn: 'Create, activate, renew, or terminate lease agreements linking a Tenant to a P-Unit. Activating a lease marks the unit Occupied and automatically generates Billing Schedules. Supports Floor Level filtering and Excel General Import.',
    summaryMy: 'Tenant နှင့် P-Unit ကို ချိတ်ဆက်သော အငှားစာချုပ်များ ဖန်တီးခြင်း၊ Activate လုပ်ခြင်း၊ သက်တမ်းတိုးခြင်း (Renew) နှင့် ရပ်စဲခြင်း (Terminate) များ လုပ်ဆောင်နိုင်ပါသည်။ Lease ကို Activate လုပ်လိုက်ပါက Billing Schedules များ အလိုအလျောက် ဖန်တီးပေးပါသည်။',
    stepsEn: [
      'Go to Organization -> Leases and click + New Lease.',
      'Select the Property, Unit, Tenant, Lease Term (Start/End dates), Rent Amount, and Billing Cycle.',
      'Save as Draft or Activate the lease. Only Active leases auto-generate recurring Billing Schedules.',
      'Filter leases by Status, Lease Type, Floor Level, or Search — or bulk import via Organization -> General Import.',
    ],
    stepsMy: [
      'Organization -> Leases သို့သွားပြီး + New Lease ကို နှိပ်ပါ။',
      'Property, Unit, Tenant, စာချုပ်သက်တမ်း (Start/End Date), ငှားရမ်းခနှင့် Billing Cycle များ ရွေးချယ်ဖြည့်သွင်းပါ။',
      'Draft အဖြစ်သိမ်းနိုင်ပြီး Activate လုပ်လိုက်သည်နှင့် Unit သည် Occupied ဖြစ်သွားကာ လစဉ် Billing Schedules များ အလိုအလျောက် ဖန်တီးပေးပါမည်။',
      'Leases list တွင် Status, Type, Floor Level တို့ဖြင့် စစ်ထုတ်နိုင်ပြီး Excel ဖြင့် အများအပြားထည့်လိုပါက Organization -> General Import ကို သုံးနိုင်ပါသည်။',
    ],
    keywords: [
      'lease', 'leases', 'contract', 'agreement', 'activate lease', 'renew', 'terminate', 'general import', 'excel import', 'expiring',
      'စာချုပ်', 'အငှားစာချုပ်', 'သက်တမ်းတိုး', 'ရပ်စဲ', 'သက်တမ်းကုန်', 'အိတ်ဆဲ',
    ],
    suggestedQuestionsEn: [
      'How many active leases do we have and which ones expire within 30 days?',
      'What happens when I activate a lease?',
      'How do I bulk import leases using General Import?',
    ],
    suggestedQuestionsMy: [
      'Active Lease ဘယ်နှစောင်ရှိပြီး ရက် ၃၀ အတွင်း သက်တမ်းကုန်မယ့် စာချုပ် ဘယ်နှစောင်ရှိလဲ?',
      'Lease ကို Activate လုပ်လိုက်ရင် ဘာတွေ အလိုအလျောက်ဖြစ်သွားမလဲ?',
      'Excel နဲ့ Lease တွေ အများကြီး ဘယ်လို Import လုပ်မလဲ?',
    ],
  },
  {
    id: 'billing-schedules',
    section: 'Billing',
    title: 'Billing Schedules & Review and Confirm',
    titleMy: 'Billing Schedules နှင့် Review & Confirm',
    route: '/admin/billing/schedules',
    routePatterns: ['/admin/billing/schedules'],
    permissions: ['billing-schedules.read'],
    summaryEn: 'Manage recurring schedules per tenant/unit, filter by Currency/Status/Cycle/Floor, and use the Review & Confirm tab (with inline Bill Date, Category pills, Floor filter, pagination, and checkbox bulk confirm) before Run Billing.',
    summaryMy: 'လစဉ်/အချိန်မှန် ကောက်ခံမည့် Charge Schedule များကို စီမံခန့်ခွဲပြီး၊ Run Billing မလုပ်မီ Review & Confirm tab (Bill Date, Category pills, Floor filter, Checkbox bulk confirm) တွင် စစ်ဆေးအတည်ပြု (Confirm) ပေးရပါသည်။',
    stepsEn: [
      'Open Billing -> Schedules. Active lease schedules appear automatically, or click + New Schedule for custom/temporary charges.',
      'Before generating invoices, switch to the Review & Confirm tab.',
      'Set the Bill Date in the top toolbar, optionally filter by Currency or Floor Level, and pick a Charge Category pill.',
      'Check specific rows to Confirm Selected, or click Confirm All for the category/floor.',
      'Only Confirmed schedules are invoiced when you run Billing -> Invoices -> Run Billing.',
    ],
    stepsMy: [
      'Billing -> Schedules ကို ဖွင့်ပါ။ Active Lease များ၏ Schedule များ အလိုအလျောက်ပေါ်နေမည်ဖြစ်ပြီး အပို Charge များအတွက် + New Schedule နှိပ်ထည့်နိုင်ပါသည်။',
      'Invoice မထုတ်မီ Review & Confirm tab သို့ ကူးပါ။',
      'အပေါ် toolbar တွင် Bill Date ရွေးပါ၊ လိုအပ်ပါက Filters မှ Currency သို့မဟုတ် Floor Level စစ်ထုတ်ပြီး Charge Category pill ကို ရွေးပါ။',
      'Checkbox ဖြင့် ရွေး၍ Confirm (selected) သို့မဟုတ် Confirm All နှိပ်၍ အတည်ပြုပါ။',
      'Confirmed ဖြစ်ထားသော Schedule များကိုသာ Billing -> Invoices -> Run Billing နှိပ်သည့်အခါ Invoice ထုတ်ပေးပါမည်။',
    ],
    keywords: [
      'schedule', 'schedules', 'billing schedule', 'review', 'confirm', 'unconfirm', 'recurring', 'pause', 'resume', 'temporary', 'pending review',
      'ဘီလ်လင်း', 'စစ်ဆေး', 'အတည်ပြု', 'ကွန်ဖမ်း', 'လစဉ်ကြေး',
    ],
    suggestedQuestionsEn: [
      'How many billing schedules are pending review vs confirmed right now?',
      'How does Review & Confirm work before Run Billing?',
      'Can I confirm only schedules on a specific floor?',
    ],
    suggestedQuestionsMy: [
      'လက်ရှိ Review စောင့်နေတဲ့ Schedule နဲ့ Confirm ပြီး Schedule ဘယ်နှခုရှိလဲ?',
      'Run Billing မလုပ်ခင် Review & Confirm ကို ဘယ်လိုသုံးရမလဲ?',
      'Floor တစ်ထပ်ချင်းစီအလိုက်ပဲ Confirm လုပ်လို့ရလား?',
    ],
  },
  {
    id: 'invoices',
    section: 'Billing',
    title: 'Invoices & Run Billing',
    titleMy: 'Invoices (ငွေတောင်းခံလွှာများ) နှင့် Run Billing',
    route: '/admin/billing/invoices',
    routePatterns: ['/admin/billing/invoices'],
    permissions: ['billing-invoices.read'],
    summaryEn: 'Generate monthly invoices from confirmed schedules via Run Billing, create manual invoices, filter by Currency/Status/Invoice Type/Floor Level/Date, download PDFs, void/credit-note, or push issued invoices to V6 ERP.',
    summaryMy: 'Confirm လုပ်ထားသော Schedule များမှ Run Billing ဖြင့် Invoice အစုလိုက်ထုတ်ခြင်း၊ Manual Invoice အသစ်ဖန်တီးခြင်း၊ Floor/Status/Date အလိုက် စစ်ထုတ်ခြင်း၊ PDF ထုတ်ခြင်းနှင့် V6 ERP ပို့ခြင်းများ ပြုလုပ်နိုင်ပါသည်။',
    stepsEn: [
      'Confirm due schedules first in Billing -> Schedules -> Review & Confirm.',
      'Open Billing -> Invoices and click Run Billing, choose the Property and As-Of Date, then run.',
      'For one-off charges, click + New Invoice to create a manual invoice.',
      'Use Filters (Currency, Status, Invoice Type, Floor Level, Date Range) to locate invoices, download PDFs, or send issued invoices to V6 ERP.',
    ],
    stepsMy: [
      'အရင်ဆုံး Billing -> Schedules -> Review & Confirm တွင် due schedules များကို Confirm လုပ်ပါ။',
      'Billing -> Invoices ကို ဖွင့်ပြီး Run Billing နှိပ်ကာ Property နှင့် Bill Date ရွေးပြီး Invoice များ ထုတ်ပါ။',
      'သီးသန့် Manual Invoice ထုတ်လိုပါက + New Invoice ကို နှိပ်ပါ။',
      'Filters (Currency, Status, Invoice Type, Floor Level, Date Range) ဖြင့် ရှာဖွေနိုင်ပြီး PDF ထုတ်ခြင်း၊ Void လုပ်ခြင်း သို့မဟုတ် V6 ERP သို့ ပို့ခြင်းများ လုပ်ဆောင်နိုင်ပါသည်။',
    ],
    keywords: [
      'invoice', 'invoices', 'bill', 'run billing', 'pdf', 'void', 'credit note', 'v6', 'erp', 'manual invoice', 'overdue', 'unpaid',
      'ငွေတောင်းခံလွှာ', 'အင်ဗွိုက်', 'ဘေလ်ထုတ်', 'ဘီလ်', 'ရက်ကျော်',
    ],
    suggestedQuestionsEn: [
      'How many overdue or unpaid invoices do we have and what is the total outstanding?',
      'How do I run monthly billing to generate invoices?',
      'How do I void an invoice or issue a credit note?',
    ],
    suggestedQuestionsMy: [
      'Overdue နဲ့ မရှင်းရသေးတဲ့ Invoice ဘယ်နှစောင်ရှိပြီး စုစုပေါင်း ဘယ်လောက်ကျန်လဲ?',
      'လစဉ် Invoice တွေကို Run Billing နဲ့ ဘယ်လိုထုတ်ရမလဲ?',
      'မှားထွက်သွားတဲ့ Invoice ကို Void / Credit Note ဘယ်လိုလုပ်မလဲ?',
    ],
  },
  {
    id: 'charge-types-meters',
    section: 'Billing',
    title: 'Charge Categories, Charge Types & Meter Setup',
    titleMy: 'Charge Categories, Charge Types နှင့် Meter Setup',
    route: '/admin/billing/charge-types',
    routePatterns: ['/admin/billing/charge-categories', '/admin/billing/charge-types', '/admin/billing/meter-setup', '/admin/billing/meter-records', '/admin/billing/settings'],
    permissions: ['billing-charge-types.read', 'charge-category.read', 'meter.read'],
    summaryEn: 'Configure Charge Categories, Charge Types (taxable, GL account, Dept/Cost Center, filterable by Floor Level), Meter Setup (electric/water sub-meters), and Penalty/Tax settings.',
    summaryMy: 'Charge Categories၊ Charge Types (GL Account, Tax ပါ/မပါ, Floor Level filter)၊ Meter Setup (မီး/ရေ မီတာများ) နှင့် Penalty/Tax settings များကို ဤနေရာများတွင် သတ်မှတ်ရပါသည်။',
    stepsEn: [
      'Create categories in Billing -> Charge Categories first.',
      'Add specific billing items in Billing -> Charge Types (map GL Account / Dept / Cost Center if accounting integration is enabled).',
      'Set up utility meters in Billing -> Meter Setup, and record monthly readings in Billing -> Meter Records.',
      'Configure late payment penalties and tax rules in Billing -> Settings.',
    ],
    stepsMy: [
      'Billing -> Charge Categories တွင် အုပ်စုများ (ဥပမာ Rent, Utilities) အရင်ဖန်တီးပါ။',
      'Billing -> Charge Types တွင် ငွေကောက်ခံမည့် ခေါင်းစဉ်များ ထည့်ပါ (Accounting integration ဖွင့်ထားပါက GL Account / Dept / Cost Center ချိတ်ပါ)။',
      'မီး/ရေ မီတာများကို Billing -> Meter Setup တွင် ထည့်ပြီး လစဉ်မီတာဖတ်ချက်များကို Billing -> Meter Records တွင် ထည့်သွင်းပါ။',
      'နောက်ကျကြေး (Penalty) နှင့် Tax စည်းမျဉ်းများကို Billing -> Settings တွင် ပြင်ဆင်နိုင်ပါသည်။',
    ],
    keywords: [
      'charge type', 'charge category', 'meter', 'meter setup', 'meter record', 'electric', 'water', 'utility', 'penalty', 'tax',
      'မီတာ', 'ရေမီတာ', 'မီးမီတာ', 'ကောက်ခံခေါင်းစဉ်', 'အခွန်',
    ],
    suggestedQuestionsEn: [
      'How do I add a new Charge Type and filter Charge Types by floor?',
      'How do Meter Setup and Meter Records connect to Billing?',
      'Where do I set up late payment penalties or tax rates?',
    ],
    suggestedQuestionsMy: [
      'Charge Type အသစ် ဘယ်လိုထည့်ပြီး Floor အလိုက် ဘယ်လိုစစ်ထုတ်မလဲ?',
      'Meter Setup နဲ့ Meter Records က Billing နဲ့ ဘယ်လိုချိတ်ဆက်သလဲ?',
      'နောက်ကျကြေး (Penalty) နဲ့ Tax ကို ဘယ်မှာသတ်မှတ်ရမလဲ?',
    ],
  },
  {
    id: 'ar-receipts',
    section: 'Accounts Receivable',
    title: 'Receipts, Aging, Collections, Refunds & Statements',
    titleMy: 'Receipts (ငွေလက်ခံ), Aging, Statements နှင့် Credits',
    route: '/admin/ar/receipts',
    routePatterns: ['/admin/ar/'],
    permissions: ['ar-receipts.read', 'ar-aging.read', 'ar-collections.read', 'ar-refunds.read', 'ar-statements.read', 'ar-credits.read'],
    summaryEn: 'Record tenant payments (Receipts) and allocate them against open invoices, track overdue balances in Aging Report & Collections, process Refunds/Credits, and generate Tenant Statements.',
    summaryMy: 'Tenant များ ပေးသွင်းသော ငွေများကို Receipt ဖွင့်၍ Invoice များနှင့် ချိတ်ဆက်ရှင်းလင်းခြင်း၊ Aging Report တွင် ကျန်ငွေစစ်ခြင်း၊ Statement နှင့် Refund/Credit များ ထုတ်ပေးနိုင်ပါသည်။',
    stepsEn: [
      'Open Accounts Receivable -> Receipts and click + New Receipt.',
      'Select the Tenant, enter Payment Method and Amount, then allocate against one or more unpaid Invoices.',
      'Once allocated, the invoice status automatically updates to Partially Paid or Paid.',
      'Use Aging Report, Collections, and Statements to follow up on overdue accounts.',
    ],
    stepsMy: [
      'Accounts Receivable -> Receipts သို့သွားပြီး + New Receipt ကို နှိပ်ပါ။',
      'Tenant, Payment Method နှင့် ငွေပမာဏ ဖြည့်ပြီး ပေးချေမည့် Invoice များကို ရွေးချယ် Allocate လုပ်ပါ။',
      'သိမ်းဆည်းပြီးပါက Invoice status သည် Partially Paid သို့မဟုတ် Paid အဖြစ် အလိုအလျောက် ပြောင်းသွားပါမည်။',
      'ကြွေးကျန်များကို Aging Report, Collections နှင့် Statements တွင် စစ်ဆေးနိုင်ပါသည်။',
    ],
    keywords: [
      'receipt', 'receipts', 'payment', 'pay invoice', 'ar', 'receivable', 'aging', 'collection', 'refund', 'statement', 'credit', 'revenue', 'collected',
      'ငွေလက်ခံ', 'ငွေပေးချေ', 'ကြွေးကျန်', 'ရီဆိ', 'ငွေရှင်း', 'ဝင်ငွေ',
    ],
    suggestedQuestionsEn: [
      'How much have we collected in receipts this month?',
      'How do I record a tenant payment (Receipt) for an invoice?',
      'Where can I generate a Tenant Statement or view Aging balances?',
    ],
    suggestedQuestionsMy: [
      'ဒီလ Receipt ငွေလက်ခံ စုစုပေါင်း ဘယ်လောက်ရထားလဲ?',
      'Tenant ငွေပေးချေမှု (Receipt) ကို Invoice နဲ့ ဘယ်လိုချိတ်သွင်းရမလဲ?',
      'Tenant Statement နဲ့ Aging Report ဘယ်မှာထုတ်ရမလဲ?',
    ],
  },
  {
    id: 'ap-expenses',
    section: 'Accounts Payable',
    title: 'AP Invoices, Payment Vouchers & Expenses',
    titleMy: 'Accounts Payable (AP Invoices, Vouchers & Expenses)',
    route: '/admin/ap/invoices',
    routePatterns: ['/admin/ap/'],
    permissions: ['ap-invoices.read', 'ap-vouchers.read', 'ap-expenses.read'],
    summaryEn: 'Manage vendor bills (AP Invoices), issue Payment Vouchers, and record operational Expenses.',
    summaryMy: 'Supplier/Vendor များထံမှ ငွေတောင်းခံလွှာများ (AP Invoices)၊ ငွေထုတ် Voucher များ (Payment Vouchers) နှင့် အသုံးစရိတ်များ (Expenses) ကို မှတ်တမ်းတင်စီမံနိုင်ပါသည်။',
    stepsEn: [
      'Record incoming supplier bills in Accounts Payable -> AP Invoices.',
      'Approve and settle vendor payments via Accounts Payable -> Payment Vouchers.',
      'Track ad-hoc operational costs in Accounts Payable -> Expenses.',
    ],
    stepsMy: [
      'Supplier ငွေတောင်းခံလွှာများကို Accounts Payable -> AP Invoices တွင် သွင်းပါ။',
      'ငွေပေးချေရန် Accounts Payable -> Payment Vouchers မှတဆင့် ထုတ်ပေးပါ။',
      'အခြားလုပ်ငန်းသုံးစရိတ်များကို Accounts Payable -> Expenses တွင် မှတ်တမ်းတင်နိုင်ပါသည်။',
    ],
    keywords: [
      'ap', 'payable', 'vendor', 'supplier', 'voucher', 'payment voucher', 'expense', 'expenses',
      'အသုံးစရိတ်', 'ငွေထုတ်', 'ဗောက်ချာ', 'ပေးရန်',
    ],
    suggestedQuestionsEn: [
      'How do I record a vendor bill (AP Invoice) and Payment Voucher?',
      'Where do I log property operational expenses?',
    ],
    suggestedQuestionsMy: [
      'Supplier AP Invoice နဲ့ Payment Voucher ဘယ်လိုသွင်းရမလဲ?',
      'အသုံးစရိတ် (Expenses) တွေကို ဘယ်မှာမှတ်တမ်းတင်ရမလဲ?',
    ],
  },
  {
    id: 'finance-gl',
    section: 'Finance',
    title: 'Finance & General Ledger (COA, Journals, P&L, Banking)',
    titleMy: 'Finance & GL (Chart of Accounts, Journal, P&L, Banking)',
    route: '/admin/gl/accounts',
    routePatterns: ['/admin/gl/', '/admin/finance/', '/admin/banking', '/admin/assets', '/admin/budgets'],
    permissions: ['finance-coa.read', 'finance-departments.read', 'finance-cost-centers.read', 'finance-payment-methods.read', 'finance-journal.read', 'finance-fiscal-periods.read', 'finance-trial-balance.read', 'finance-detailed-trial.read', 'finance-pnl.read', 'finance-balance-sheet.read', 'finance-cash-flow.read', 'finance-budgets.read', 'finance-assets.read', 'finance-banking.read', 'finance-gateway.read'],
    summaryEn: 'Full accounting suite including Chart of Accounts, Department & Cost Centers, Journal Entries, Fiscal Periods, Trial Balance, P&L, Balance Sheet, Cash Flow, Budgets, Fixed Assets, and Banking.',
    summaryMy: 'Chart of Accounts, Department & Cost Centers, Journal Entries, Fiscal Periods, Trial Balance, Profit & Loss, Balance Sheet, Budgets, Fixed Assets နှင့် Banking များကို စီမံခန့်ခွဲနိုင်ပါသည်။',
    stepsEn: [
      'Set up accounts in Finance -> Chart of Accounts, plus Departments and Cost Centers.',
      'Review posted accounting entries in Finance -> Journal Entries.',
      'View financial statements under Trial Balance, P&L, Balance Sheet, and Cash Flow.',
    ],
    stepsMy: [
      'Finance -> Chart of Accounts နှင့် Department / Cost Center များကို အရင်သတ်မှတ်ပါ။',
      'စာရင်းသွင်းချက်များကို Finance -> Journal Entries တွင် စစ်ဆေးနိုင်ပါသည်။',
      'ဘဏ္ဍာရေးရှင်းတမ်းများကို Trial Balance, P&L, Balance Sheet နှင့် Cash Flow တွင် ကြည့်ရှုနိုင်ပါသည်။',
    ],
    keywords: [
      'finance', 'gl', 'ledger', 'coa', 'chart of accounts', 'journal', 'trial balance', 'pnl', 'profit', 'balance sheet', 'cash flow', 'budget', 'fixed asset', 'banking', 'cost center', 'department center',
      'စာရင်းကိုင်', 'ဘဏ်', 'အရှုံးအမြတ်', 'ဘတ်ဂျက်', 'ဂျာနယ်',
    ],
    suggestedQuestionsEn: [
      'Where do I manage Chart of Accounts, Departments, and Cost Centers?',
      'Where can I view Trial Balance, P&L, and Balance Sheet?',
    ],
    suggestedQuestionsMy: [
      'Chart of Accounts, Department နဲ့ Cost Center တွေ ဘယ်မှာပြင်ရမလဲ?',
      'Trial Balance, P&L နဲ့ Balance Sheet တွေ ဘယ်မှာကြည့်ရမလဲ?',
    ],
  },
  {
    id: 'reports',
    section: 'Reports',
    title: 'Reports (Invoice, Lease, Tenant, Unit, Meter Record)',
    titleMy: 'Reports (အစီရင်ခံစာများ)',
    route: '/reports/invoices',
    routePatterns: ['/reports/'],
    permissions: ['reports-invoices.read', 'reports-leases.read', 'reports-tenants.read', 'reports-units.read', 'reports-meter-records.read'],
    summaryEn: 'Generate, preview in a new tab, print, and export filtered reports for Invoices, Leases, Tenants, Units, and Meter Records (Detail & Summary modes).',
    summaryMy: 'Invoice Report, Lease Report, Tenant Report, Unit Report နှင့် Meter Record Report (Detail & Summary) များကို filter စစ်ထုတ်ပြီး Preview / Print / Export ထုတ်ယူနိုင်ပါသည်။',
    stepsEn: [
      'Open the Reports section in the left sidebar and choose the report you need.',
      'Select filters such as Date Range, Floor, Unit, Tenant, or Status.',
      'Click Preview or Export (Excel / PDF / Print) to download or print the report.',
    ],
    stepsMy: [
      'ဘယ်ဘက် Sidebar ရှိ Reports အောက်မှ လိုချင်သော Report ကို ရွေးပါ။',
      'Date Range, Floor, Unit, Tenant သို့မဟုတ် Status filter များ ရွေးချယ်ပါ။',
      'Preview ကြည့်ခြင်း သို့မဟုတ် Print / Excel / PDF ထုတ်ယူခြင်း ပြုလုပ်နိုင်ပါသည်။',
    ],
    keywords: [
      'report', 'reports', 'export', 'excel', 'print', 'invoice report', 'lease report', 'tenant report', 'unit report', 'meter record report',
      'အစီရင်ခံစာ', 'ရီပို့', 'ပရင့်ထုတ်',
    ],
    suggestedQuestionsEn: [
      'What reports are available in PMS?',
      'How do I view the Meter Record Report in Detail or Summary mode?',
      'How do I export an Invoice or Lease report?',
    ],
    suggestedQuestionsMy: [
      'PMS မှာ ဘယ် Report တွေ ထုတ်လို့ရသလဲ?',
      'Meter Record Report ကို Detail နဲ့ Summary ဘယ်လိုကြည့်မလဲ?',
      'Invoice / Lease Report ကို ဘယ်လို Export ထုတ်မလဲ?',
    ],
  },
  {
    id: 'admin-users',
    section: 'Administration',
    title: 'Users Management',
    titleMy: 'Users (အသုံးပြုသူများ) စီမံခန့်ခွဲခြင်း',
    route: '/admin/users',
    routePatterns: ['/admin/users'],
    permissions: ['users.read'],
    summaryEn: 'Create and manage staff accounts, assign Roles, activate/deactivate or unlock user accounts, and view user details under Administration -> Users.',
    summaryMy: 'Administration -> Users တွင် ဝန်ထမ်းအကောင့်များ ဖန်တီးခြင်း၊ Role ချိတ်ပေးခြင်း၊ အကောင့် ဖွင့်/ပိတ်/Unlock လုပ်ခြင်းနှင့် အသုံးပြုသူ အချက်အလက်များကို စီမံနိုင်ပါသည်။',
    stepsEn: [
      'Go to Administration -> Users to view active, inactive, and locked staff accounts.',
      'Click + Add User to create a new staff account and assign one or more Roles.',
      'Open a user profile to update details, reset status, or adjust assigned roles.',
    ],
    stepsMy: [
      'Administration -> Users တွင် Active, Inactive နှင့် Locked ဝန်ထမ်းအကောင့်များကို ကြည့်နိုင်ပါသည်။',
      '+ Add User ကိုနှိပ်ပြီး ဝန်ထမ်းအကောင့်အသစ်ဖွင့်ကာ သက်ဆိုင်ရာ Role များ ချိတ်ပေးပါ။',
      'User တစ်ဦးချင်းစီကို ဖွင့်၍ အချက်အလက်ပြင်ဆင်ခြင်း သို့မဟုတ် Role ပြောင်းလဲခြင်း လုပ်နိုင်ပါသည်။',
    ],
    keywords: [
      'administration', 'admin', 'user', 'users', 'staff', 'account', 'accounts', 'user list', 'add user', 'create user', 'locked user',
      'စီမံခန့်ခွဲရေး', 'အသုံးပြုသူ', 'ယူဆာ', 'အကောင့်', 'ဝန်ထမ်း',
    ],
    suggestedQuestionsEn: [
      'How many active and locked users do we have?',
      'How do I create a staff user account and assign a role?',
    ],
    suggestedQuestionsMy: [
      'လက်ရှိ Active ဖြစ်နေတဲ့ User ဘယ်နှဦးရှိလဲ?',
      'ဝန်ထမ်း User အကောင့်အသစ် ဘယ်လိုဖွင့်ရမလဲ?',
    ],
  },
  {
    id: 'admin-roles',
    section: 'Administration',
    title: 'Roles & Permissions',
    titleMy: 'Roles နှင့် Permissions စီမံခန့်ခွဲခြင်း',
    route: '/admin/roles',
    routePatterns: ['/admin/roles'],
    permissions: ['roles.read'],
    summaryEn: 'Control which users can see and edit each menu. Sidebar menus automatically show or hide based on each user’s assigned Role permissions, Property scope, Floor scope, and Company Feature flags.',
    summaryMy: 'User တစ်ဦးချင်းစီ ဘယ် Menu တွေ မြင်ခွင့်/ပြင်ခွင့် ရှိမလဲဆိုတာကို Roles & Permissions ဖြင့် ထိန်းချုပ်ထားပါသည်။ Sidebar menu များသည် User ၏ Role permission, Property scope, Floor scope နှင့် Company feature settings အလိုက် အလိုအလျောက် ပေါ်/ပျောက် လုပ်ဆောင်ပါသည်။',
    stepsEn: [
      'Go to Administration -> Roles & Permissions to create roles (e.g. Leasing Officer, Accountant) and assign module permissions.',
      'You can restrict a role to specific Properties or Floors.',
      'If a user cannot see a menu, check: (1) their assigned Role permissions, (2) their Property scope, and (3) Company Feature flags in Organization -> Company.',
    ],
    stepsMy: [
      'Administration -> Roles & Permissions တွင် Role များ (ဥပမာ Leasing Officer, Accountant) ဖန်တီးပြီး လိုအပ်သော module permission များ သတ်မှတ်ပေးပါ။',
      'Role တစ်ခုကို သီးသန့် Property သို့မဟုတ် Floor အလိုက်လည်း ကန့်သတ်နိုင်ပါသည်။',
      'User တစ်ယောက်မှာ Menu မပေါ်ပါက (၁) သူ့ Role ၏ permission၊ (၂) Property scope နှင့် (၃) Organization -> Company ရှိ Feature flags များကို စစ်ဆေးပါ။',
    ],
    keywords: [
      'administration', 'role', 'roles', 'permission', 'permissions', 'assign permission', 'access', 'menu missing', 'cannot see menu', 'hidden menu',
      'စီမံခန့်ခွဲရေး', 'ရိုးလ်', 'ပါမစ်ရှင်', 'ခွင့်ပြုချက်', 'မီနူးမပေါ်', 'မမြင်ရ',
    ],
    suggestedQuestionsEn: [
      'Why can a user not see a menu in the sidebar?',
      'How do I create a Role and assign permissions?',
      'How do I restrict a user to a specific Property or Floor?',
    ],
    suggestedQuestionsMy: [
      'User တစ်ယောက်မှာ Sidebar menu မပေါ်တာ ဘာကြောင့်လဲ?',
      'Role အသစ်ဖန်တီးပြီး Permission ဘယ်လိုပေးရမလဲ?',
      'User ကို Property သို့မဟုတ် Floor သီးသန့်ပဲ ကြည့်ခွင့် ဘယ်လိုကန့်သတ်မလဲ?',
    ],
  },
  {
    id: 'admin-departments',
    section: 'Administration',
    title: 'Divisions / Departments',
    titleMy: 'Divisions (ဌာနများ) စီမံခန့်ခွဲခြင်း',
    route: '/admin/departments',
    routePatterns: ['/admin/departments'],
    permissions: ['departments.read'],
    summaryEn: 'Manage organization divisions/departments under Administration -> Divisions to group staff and structure company hierarchy.',
    summaryMy: 'Administration -> Divisions တွင် ကုမ္ပဏီ၏ ဌာနများ (Divisions/Departments) ကို ဖန်တီးခြင်းနှင့် စီမံခန့်ခွဲခြင်း လုပ်ဆောင်နိုင်ပါသည်။',
    stepsEn: [
      'Go to Administration -> Divisions to view all active divisions/departments.',
      'Click + Add Division to create a new department with name and code.',
      'Edit or deactivate divisions as your organization structure changes.',
    ],
    stepsMy: [
      'Administration -> Divisions တွင် လက်ရှိ ဌာနစာရင်းများကို ကြည့်ရှုနိုင်ပါသည်။',
      '+ Add Division ကိုနှိပ်ပြီး ဌာနအမည်နှင့် ကုဒ်အသစ် ထည့်သွင်းနိုင်ပါသည်။',
      'ဌာနအချက်အလက်များကို လိုအပ်သလို ပြင်ဆင်နိုင်ပါသည်။',
    ],
    keywords: [
      'administration', 'division', 'divisions', 'department', 'departments',
      'စီမံခန့်ခွဲရေး', 'ဌာန', 'ဌာနများ',
    ],
    suggestedQuestionsEn: [
      'How many active divisions/departments do we have?',
      'How do I create a new Division?',
    ],
    suggestedQuestionsMy: [
      'လက်ရှိ ဌာန (Divisions) ဘယ်နှခုရှိလဲ?',
      'Division အသစ် ဘယ်လိုထည့်ရမလဲ?',
    ],
  },
  {
    id: 'admin-positions',
    section: 'Administration',
    title: 'Positions',
    titleMy: 'Positions (ရာထူးများ) စီမံခန့်ခွဲခြင်း',
    route: '/admin/positions',
    routePatterns: ['/admin/positions'],
    permissions: ['positions.read'],
    summaryEn: 'Configure staff job titles and hierarchy levels under Administration -> Positions.',
    summaryMy: 'Administration -> Positions တွင် ဝန်ထမ်းရာထူးအမည်များနှင့် အဆင့် (Level) များကို သတ်မှတ်စီမံနိုင်ပါသည်။',
    stepsEn: [
      'Go to Administration -> Positions to view configured staff positions.',
      'Click + Add Position to define a new job title and level.',
      'Assign positions to staff accounts under Users.',
    ],
    stepsMy: [
      'Administration -> Positions တွင် သတ်မှတ်ထားသော ရာထူးစာရင်းများကို ကြည့်နိုင်ပါသည်။',
      '+ Add Position ကိုနှိပ်ပြီး ရာထူးအမည်နှင့် အဆင့်အသစ် ထည့်သွင်းနိုင်ပါသည်။',
    ],
    keywords: [
      'administration', 'position', 'positions', 'job title', 'designation',
      'စီမံခန့်ခွဲရေး', 'ရာထူး', 'ရာထူးများ',
    ],
    suggestedQuestionsEn: [
      'What staff positions are currently configured?',
      'How do I add a new Position?',
    ],
    suggestedQuestionsMy: [
      'လက်ရှိ ရာထူး (Positions) ဘယ်နှခု သတ်မှတ်ထားလဲ?',
      'Position အသစ် ဘယ်လိုထည့်ရမလဲ?',
    ],
  },
  {
    id: 'security-settings',
    section: 'Settings',
    title: 'Security Audit Log, MFA & Profile Settings',
    titleMy: 'Security Audit Log, MFA နှင့် Profile Settings',
    route: '/settings/security',
    routePatterns: ['/settings/'],
    permissions: ['settings-security.read', 'settings-profile.read', 'settings-notifications.read'],
    summaryEn: 'Review login/action Audit Logs (with device/browser & IP), configure MFA / password policy, update Notification preferences, and manage your user profile.',
    summaryMy: 'User များ၏ Login နှင့် လုပ်ဆောင်ချက် Audit Logs (Device/Browser နှင့် IP အပါအဝင်) စစ်ဆေးခြင်း၊ MFA/Password လုံခြုံရေး၊ Notification settings နှင့် ကိုယ်ပိုင် Profile ပြင်ဆင်နိုင်ပါသည်။',
    stepsEn: [
      'Open Settings -> Security to inspect Audit Logs, manage active sessions, or configure MFA.',
      'Open Settings -> Notification Prefs to choose which alerts you receive.',
      'Open Settings -> My Profile to update your display name, avatar, or password.',
    ],
    stepsMy: [
      'Settings -> Security တွင် Audit Logs, Active Sessions နှင့် MFA လုံခြုံရေးများ စစ်ဆေးနိုင်ပါသည်။',
      'Settings -> Notification Prefs တွင် အသိပေးချက်များ ရွေးချယ်သတ်မှတ်နိုင်ပါသည်။',
      'Settings -> My Profile တွင် ကိုယ်ပိုင်အချက်အလက်နှင့် Password ပြောင်းနိုင်ပါသည်။',
    ],
    keywords: [
      'security', 'audit', 'audit log', 'activity', 'mfa', '2fa', 'password', 'profile', 'notification pref', 'session',
      'လုံခြုံရေး', 'မှတ်တမ်း', 'စကားဝှက်', 'ပရိုဖိုင်',
    ],
    suggestedQuestionsEn: [
      'Where can I view user login and activity Audit Logs?',
      'How do I change my password or enable MFA?',
    ],
    suggestedQuestionsMy: [
      'User တွေရဲ့ Login နဲ့ Activity Audit Log ကို ဘယ်မှာစစ်ရမလဲ?',
      'Password ပြောင်းတာနဲ့ MFA ဖွင့်တာ ဘယ်မှာလုပ်ရမလဲ?',
    ],
  },
  {
    id: 'maintenance-pm',
    section: 'Maintenance',
    title: 'Maintenance Tickets, Work Orders & Preventive Maintenance',
    titleMy: 'Maintenance Tickets, Work Orders နှင့် Preventive Maintenance',
    route: '/admin/maintenance/tickets',
    routePatterns: ['/admin/maintenance', '/admin/pm'],
    permissions: ['maintenance-dashboard.read', 'maintenance-tickets.read', 'maintenance-technicians.read', 'maintenance-sla.read', 'maintenance-pm.read', 'maintenance-pm-calendar.read'],
    summaryEn: 'Log tenant or staff repair requests as Tickets, assign Technicians via Work Orders, monitor SLA deadlines, and schedule recurring Preventive Maintenance.',
    summaryMy: 'ပြုပြင်ထိန်းသိမ်းရေး တောင်းဆိုချက်များကို Tickets အဖြစ်ဖွင့်ခြင်း၊ Technician များထံ Work Order ချပေးခြင်း၊ SLA စောင့်ကြည့်ခြင်းနှင့် ပုံမှန်စစ်ဆေးမှု Preventive Maintenance များ စီမံနိုင်ပါသည်။',
    stepsEn: [
      'Go to Maintenance -> Tickets to log and prioritize repair issues (P1–P4).',
      'Create and assign Work Orders to technicians and track completion status.',
      'Use Preventive Maintenance schedules for recurring equipment servicing.',
    ],
    stepsMy: [
      'Maintenance -> Tickets တွင် ပြုပြင်ရန်ကိစ္စများ (P1–P4) မှတ်တမ်းတင်ပါ။',
      'Technician များထံ Work Order ချပေးပြီး ပြီးစီးမှုအခြေအနေ စောင့်ကြည့်နိုင်ပါသည်။',
      'ပုံမှန်စက်ပစ္စည်းစစ်ဆေးမှုများအတွက် Preventive Maintenance schedules ကို သုံးနိုင်ပါသည်။',
    ],
    keywords: [
      'maintenance', 'ticket', 'work order', 'technician', 'repair', 'sla', 'preventive', 'pm',
      'ပြုပြင်ရေး', 'ပြင်ဆင်', 'စက်ပြင်',
    ],
    suggestedQuestionsEn: [
      'How many open or urgent maintenance tickets do we have right now?',
      'How do I create a Maintenance Ticket and assign a Work Order?',
    ],
    suggestedQuestionsMy: [
      'လက်ရှိ ဖွင့်ထားတဲ့ Maintenance Ticket ဘယ်နှခုရှိပြီး အရေးကြီး P1 ဘယ်နှခုရှိလဲ?',
      'Maintenance Ticket ဖွင့်ပြီး Work Order ဘယ်လိုချပေးရမလဲ?',
    ],
  },
  {
    id: 'crm-parking',
    section: 'Operations',
    title: 'CRM Leads, Campaigns & Parking Management',
    titleMy: 'CRM (Lead Pipeline) နှင့် Parking စီမံခန့်ခွဲမှု',
    route: '/admin/crm/leads',
    routePatterns: ['/admin/crm', '/admin/parking'],
    permissions: ['crm-leads.read', 'crm-campaigns.read', 'parking-overview.read', 'parking-allocations.read', 'parking-visitors.read', 'parking-gate-logs.read', 'parking-vehicles.read'],
    summaryEn: 'Track prospective tenant inquiries in CRM Lead Pipeline & Campaigns, and manage Parking Zones, Slots, Tenant Allocations, Vehicle Registry, Visitor Passes, and Gate Logs.',
    summaryMy: 'အခန်းစုံစမ်းသူများကို CRM Lead Pipeline တွင် မှတ်တမ်းတင်ခြင်းနှင့် ကားပါကင် Zone/Slot နေရာချထားခြင်း၊ ယာဉ်မှတ်ပုံတင်နှင့် ဧည့်သည်ကားဝင်ထွက်မှုများ စီမံနိုင်ပါသည်။',
    stepsEn: [
      'Manage new inquiries and follow-ups in CRM -> Lead Pipeline.',
      'Configure parking zones/slots in Parking -> Parking Overview and assign to tenants in Allocations.',
      'Track visitor passes and gate entry/exit records in Visitor Parking and Gate Logs.',
    ],
    stepsMy: [
      'အခန်းစုံစမ်းသူများကို CRM -> Lead Pipeline တွင် ထည့်သွင်းစောင့်ကြည့်နိုင်ပါသည်။',
      'ကားပါကင်နေရာများကို Parking -> Allocations တွင် Tenant များထံ ချပေးနိုင်ပါသည်။',
      'ဧည့်သည်ကားဝင်ထွက်မှတ်တမ်းများကို Visitor Parking နှင့် Gate Logs တွင် ကြည့်နိုင်ပါသည်။',
    ],
    keywords: [
      'crm', 'lead', 'pipeline', 'campaign', 'parking', 'slot', 'zone', 'vehicle', 'visitor pass', 'gate log',
      'ပါကင်', 'ကားပါကင်', 'ကား', 'စုံစမ်းသူ',
    ],
    suggestedQuestionsEn: [
      'How do I track prospective tenants in CRM Lead Pipeline?',
      'How do I allocate a parking slot to a tenant?',
    ],
    suggestedQuestionsMy: [
      'အခန်းစုံစမ်းသူတွေကို CRM Lead Pipeline မှာ ဘယ်လိုမှတ်တမ်းတင်မလဲ?',
      'Tenant ကို ကားပါကင် Slot ဘယ်လိုချပေးရမလဲ?',
    ],
  },
  {
    id: 'facility-inventory-housekeeping',
    section: 'Facility',
    title: 'Facility Assets, Inventory & Housekeeping',
    titleMy: 'Facility Assets, Inventory နှင့် Housekeeping',
    route: '/admin/facility/assets',
    routePatterns: ['/admin/facility', '/admin/inventory', '/admin/housekeeping'],
    permissions: ['facility-assets.read', 'facility-cam.read', 'facility-schedule.read', 'inventory-dashboard.read', 'inventory-items.read', 'inventory-stock.read', 'inventory-stores.read', 'inventory-movements.read', 'inventory-purchase-req.read', 'housekeeping-dashboard.read', 'housekeeping-tasks.read', 'housekeeping-schedules.read', 'housekeeping-zones.read', 'housekeeping-inspections.read'],
    summaryEn: 'Manage building equipment/facility assets, CAM/utility logs, spare parts Inventory stock, and daily Housekeeping tasks.',
    summaryMy: 'အဆောက်အဦ စက်ပစ္စည်းများ (Facility Assets)၊ အပိုပစ္စည်းစတော့ (Inventory) နှင့် သန့်ရှင်းရေးတာဝန်များ (Housekeeping) ကို စီမံခန့်ခွဲနိုင်ပါသည်။',
    stepsEn: [
      'Track building equipment and CAM costs under Facility.',
      'Monitor spare parts stock levels and stock movements under Inventory.',
      'Schedule and verify daily cleaning tasks under Housekeeping.',
    ],
    stepsMy: [
      'အဆောက်အဦစက်ပစ္စည်းများကို Facility section တွင် မှတ်တမ်းတင်နိုင်ပါသည်။',
      'အပိုပစ္စည်းအဝင်အထွက်ကို Inventory section တွင် စစ်ဆေးနိုင်ပါသည်။',
      'နေ့စဉ်သန့်ရှင်းရေးတာဝန်များကို Housekeeping section တွင် စီမံနိုင်ပါသည်။',
    ],
    keywords: [
      'facility', 'cam', 'inventory', 'stock', 'spare part', 'housekeeping', 'cleaning',
      'စတော့', 'ပစ္စည်း', 'သန့်ရှင်းရေး',
    ],
    suggestedQuestionsEn: [
      'How do I manage Inventory stock or Housekeeping tasks?',
    ],
    suggestedQuestionsMy: [
      'Inventory စတော့ နဲ့ Housekeeping တာဝန်တွေကို ဘယ်မှာစီမံရမလဲ?',
    ],
  },
  {
    id: 'documents-workflows-integrations',
    section: 'System',
    title: 'Documents, Workflows, Notifications & Integrations',
    titleMy: 'Documents, Workflows, Notifications နှင့် Integrations',
    route: '/documents',
    routePatterns: ['/documents', '/workflows', '/notifications', '/admin/developer'],
    permissions: ['documents.read', 'workflows-tasks.read', 'workflows-engine.read', 'developer-integrations.read', 'developer-webhooks.read', 'developer-api-keys.read', 'developer-bms.read', 'developer-cron-jobs.read'],
    summaryEn: 'Store contracts/KYC files in Documents, automate approvals in Workflows, manage Notification Templates, and configure V6 ERP, Webhooks, API Keys, and Cron Jobs under Developer.',
    summaryMy: 'စာချုပ်နှင့် KYC ဖိုင်များ (Documents)၊ Approval Workflows၊ Notification Templates နှင့် Developer အောက်ရှိ V6 ERP Integration, Webhooks, API Keys, Cron Jobs များကို စီမံနိုင်ပါသည်။',
    stepsEn: [
      'Upload and organize lease/tenant files in Documents.',
      'Configure multi-step approval flows under Workflows.',
      'Manage V6 ERP accounting sync, Webhooks, and API Keys in Developer -> Integrations.',
    ],
    stepsMy: [
      'စာချုပ်နှင့် အရေးကြီးဖိုင်များကို Documents တွင် သိမ်းဆည်းနိုင်ပါသည်။',
      'Approval အဆင့်ဆင့်ကို Workflows တွင် သတ်မှတ်နိုင်ပါသည်။',
      'V6 ERP ချိတ်ဆက်မှု၊ Webhooks နှင့် API Keys များကို Developer -> Integrations တွင် ပြင်ဆင်နိုင်ပါသည်။',
    ],
    keywords: [
      'document', 'folder', 'workflow', 'approval', 'notification', 'template', 'developer', 'integration', 'webhook', 'api key', 'cron', 'v6 erp',
      'ဖိုင်', 'စာရွက်စာတမ်း', 'အတည်ပြုချက်', 'အသိပေးချက်',
    ],
    suggestedQuestionsEn: [
      'Where do I upload lease documents or configure V6 ERP integration?',
    ],
    suggestedQuestionsMy: [
      'စာချုပ်ဖိုင်တွေ ဘယ်မှာသိမ်းပြီး V6 ERP integration ကို ဘယ်မှာချိတ်ရမလဲ?',
    ],
  },
];

export const AI_USE_PERMISSION = 'ai-assistant.use';

export function isAdminRoles(roles: string[]): boolean {
  return roles.some((r) => {
    const normalized = r.toLowerCase().replace(/\s+/g, '_');
    return normalized === 'admin' || normalized === 'super_admin';
  });
}

export function isSuperAdminRoles(roles: string[]): boolean {
  return roles.some((r) => r.toLowerCase().replace(/\s+/g, '_') === 'super_admin');
}

export function hasUserPermission(
  userPermissions: string[],
  userRoles: string[],
  required: string[],
): boolean {
  if (required.length === 0) return true;
  if (isAdminRoles(userRoles)) return true;
  return required.some((p) => userPermissions.includes(p));
}

export function canUserAccessEntry(
  entry: PmsGuideEntry,
  userPermissions: string[],
  userRoles: string[],
): boolean {
  return hasUserPermission(userPermissions, userRoles, entry.permissions);
}

export function findCurrentTopic(pathname?: string): PmsGuideEntry | undefined {
  if (!pathname) return undefined;
  const clean = pathname.trim().toLowerCase();
  return PMS_KNOWLEDGE_BASE.find((entry) =>
    entry.routePatterns.some((pattern) => clean === pattern || clean.startsWith(`${pattern}/`) || clean.startsWith(pattern)),
  );
}

const GUIDE_STOP_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her', 'was',
  'one', 'our', 'out', 'has', 'have', 'how', 'many', 'much', 'what', 'where', 'when',
  'who', 'why', 'which', 'with', 'this', 'that', 'from', 'they', 'will', 'would',
  'there', 'their', 'about', 'into', 'your', 'does', 'did', 'use', 'using', 'get',
  'see', 'show', 'give', 'tell', 'list', 'check', 'please', 'need', 'want', 'know',
  'we', 'do', 'to', 'of', 'in', 'is', 'it', 'on', 'or', 'as', 'at', 'by', 'be',
  'me', 'my', 'no', 'so', 'up', 'if', 'am', 'an', 'us', 'hi', 'hey',
]);

export function findMatchingGuides(query: string, limit = 4): PmsGuideEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const tokens = q
    .split(/[\s,?.!/\-_]+/)
    .filter((t) => t.length >= 2 && !GUIDE_STOP_WORDS.has(t));

  const scored = PMS_KNOWLEDGE_BASE.map((entry) => {
    let score = 0;
    const haystack = [
      entry.title,
      entry.titleMy,
      entry.section,
      entry.summaryEn,
      entry.summaryMy,
      ...entry.keywords,
    ]
      .join(' ')
      .toLowerCase();

    for (const kw of entry.keywords) {
      const kwLower = kw.toLowerCase();
      const isAscii = /^[a-z0-9\s\-]+$/.test(kwLower);
      const isShortAscii = /^[a-z0-9]{1,3}$/.test(kwLower);
      if (isShortAscii) {
        if (new RegExp(`\\b${kwLower}\\b`, 'i').test(q)) score += 6;
      } else if (isAscii) {
        if (new RegExp(`\\b${kwLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(q)) {
          score += 6;
        } else if (tokens.some((t) => t.length >= 4 && (kwLower === t || kwLower.startsWith(t) || t.startsWith(kwLower)))) {
          score += 3;
        }
      } else if (q.includes(kwLower)) {
        score += 6;
      } else if (tokens.some((t) => t.length >= 3 && (kwLower.includes(t) || t.includes(kwLower)))) {
        score += 2;
      }
    }

    for (const token of tokens) {
      if (token.length < 3 && /^[a-z0-9]+$/.test(token)) continue;
      if (entry.title.toLowerCase().includes(token) || entry.titleMy.toLowerCase().includes(token)) {
        score += 4;
      } else if (haystack.includes(token)) {
        score += 1;
      }
    }

    return { entry, score };
  });

  return scored
    .filter((s) => s.score >= 5)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.entry);
}
