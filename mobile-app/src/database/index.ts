import './polyfills';
import { Database } from '@nozbe/watermelondb';
import { adapter } from './adapter';
import { Product } from './models/Product';
import { Customer } from './models/Customer';
import { Order } from './models/Order';
import { OrderItem } from './models/OrderItem';
import { SyncQueue } from './models/SyncQueue';
import Promotion from './models/Promotion';
import LoadRequest from './models/LoadRequest';
import LoadRequestItem from './models/LoadRequestItem';
import BeatPlan from './models/BeatPlan';
import BeatPlanItem from './models/BeatPlanItem';
import Invoice from './models/Invoice';
import SalesReturn from './models/SalesReturn';
import ReturnItem from './models/ReturnItem';
import MerchandisingVisit from './models/MerchandisingVisit';
import MerchandisingPhoto from './models/MerchandisingPhoto';
import CompetitorTracking from './models/CompetitorTracking';
import Collection from './models/Collection';
import CustomerVisit from './models/CustomerVisit';
import Settlement from './models/Settlement';
import StockCount from './models/StockCount';
import CustomerPricing from './models/CustomerPricing';

export const database = new Database({
    adapter,
    modelClasses: [
        Product,
        Customer,
        Order,
        OrderItem,
        SyncQueue,
        Promotion,
        LoadRequest,
        LoadRequestItem,
        BeatPlan,
        BeatPlanItem,
        Invoice,
        SalesReturn,
        ReturnItem,
        MerchandisingVisit,
        MerchandisingPhoto,
        CompetitorTracking,
        Collection,
        CustomerVisit,
        Settlement,
        StockCount,
        CustomerPricing,
    ],
});
