export const translations = {
    en: {
        // Navigation
        dashboard: 'Dashboard',
        customers: 'Customers',
        products: 'Products',
        categories: 'Categories',
        orders: 'Orders',
        invoices: 'Invoices',
        deliveries: 'Deliveries',
        collections: 'Collections',
        routes: 'Routes',
        vanStock: 'Van Stock',
        settings: 'Settings',
        logout: 'Logout',

        // Dashboard
        totalRevenue: 'Total Revenue',
        totalOrders: 'Total Orders',
        activeCustomers: 'Active Customers',
        pendingDeliveries: 'Pending Deliveries',
        recentOrders: 'Recent Orders',
        topProducts: 'Top Products',
        salesTrend: 'Sales Trend',

        // Common
        add: 'Add',
        edit: 'Edit',
        delete: 'Delete',
        save: 'Save',
        cancel: 'Cancel',
        search: 'Search',
        filter: 'Filter',
        export: 'Export',
        import: 'Import',
        actions: 'Actions',
        status: 'Status',
        date: 'Date',
        amount: 'Amount',
        total: 'Total',

        // Customer
        customerName: 'Customer Name',
        customerNameAr: 'Customer Name (Arabic)',
        email: 'Email',
        phone: 'Phone',
        address: 'Address',
        city: 'City',
        creditLimit: 'Credit Limit',
        currentBalance: 'Current Balance',

        // Product
        productName: 'Product Name',
        category: 'Category',
        price: 'Price',
        cost: 'Cost',
        stock: 'Stock',
        minStock: 'Min Stock',

        // Order
        orderNumber: 'Order Number',
        customer: 'Customer',
        orderDate: 'Order Date',
        deliveryDate: 'Delivery Date',
        orderStatus: 'Order Status',
        paymentStatus: 'Payment Status',

        // Status values
        active: 'Active',
        inactive: 'Inactive',
        pending: 'Pending',
        confirmed: 'Confirmed',
        delivered: 'Delivered',
        cancelled: 'Cancelled',
        paid: 'Paid',
        unpaid: 'Unpaid',

        // Messages
        addSuccess: 'Added successfully',
        updateSuccess: 'Updated successfully',
        deleteSuccess: 'Deleted successfully',
        error: 'An error occurred',
        confirmDelete: 'Are you sure you want to delete?',
    },
    ar: {
        // Navigation
        dashboard: 'لوحة التحكم',
        customers: 'العملاء',
        products: 'المنتجات',
        categories: 'الفئات',
        orders: 'الطلبات',
        invoices: 'الفواتير',
        deliveries: 'التسليمات',
        collections: 'المجموعات',
        routes: 'المسارات',
        vanStock: 'مخزون الشاحنة',
        settings: 'الإعدادات',
        logout: 'تسجيل الخروج',

        // Dashboard
        totalRevenue: 'إجمالي الإيرادات',
        totalOrders: 'إجمالي الطلبات',
        activeCustomers: 'العملاء النشطون',
        pendingDeliveries: 'التسليمات المعلقة',
        recentOrders: 'الطلبات الأخيرة',
        topProducts: 'أفضل المنتجات',
        salesTrend: 'اتجاه المبيعات',

        // Common
        add: 'إضافة',
        edit: 'تعديل',
        delete: 'حذف',
        save: 'حفظ',
        cancel: 'إلغاء',
        search: 'بحث',
        filter: 'تصفية',
        export: 'تصدير',
        import: 'استيراد',
        actions: 'الإجراءات',
        status: 'الحالة',
        date: 'التاريخ',
        amount: 'المبلغ',
        total: 'الإجمالي',

        // Customer
        customerName: 'اسم العميل',
        customerNameAr: 'اسم العميل (بالعربية)',
        email: 'البريد الإلكتروني',
        phone: 'الهاتف',
        address: 'العنوان',
        city: 'المدينة',
        creditLimit: 'حد الائتمان',
        currentBalance: 'الرصيد الحالي',

        // Product
        productName: 'اسم المنتج',
        category: 'الفئة',
        price: 'السعر',
        cost: 'التكلفة',
        stock: 'المخزون',
        minStock: 'الحد الأدنى للمخزون',

        // Order
        orderNumber: 'رقم الطلب',
        customer: 'العميل',
        orderDate: 'تاريخ الطلب',
        deliveryDate: 'تاريخ التسليم',
        orderStatus: 'حالة الطلب',
        paymentStatus: 'حالة الدفع',

        // Status values
        active: 'نشط',
        inactive: 'غير نشط',
        pending: 'قيد الانتظار',
        confirmed: 'مؤكد',
        delivered: 'تم التسليم',
        cancelled: 'ملغى',
        paid: 'مدفوع',
        unpaid: 'غير مدفوع',

        // Messages
        addSuccess: 'تمت الإضافة بنجاح',
        updateSuccess: 'تم التحديث بنجاح',
        deleteSuccess: 'تم الحذف بنجاح',
        error: 'حدث خطأ',
        confirmDelete: 'هل أنت متأكد من الحذف؟',
    },
};

export type Language = 'en' | 'ar';
export type TranslationKey = keyof typeof translations.en;
